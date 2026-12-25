//! Frames on the socket to Node: u32 little-endian length, then that many bytes of JSON.
//! JSON because Node parses it natively and the payloads are small; `u64` travels as `{"$u64":"…"}`
//! (Node turns it into a BigInt) and `option::none` as `null` (Node turns it into `undefined`).
//!
//! Both directions have a largest frame. What waits to be sent is bounded in bytes: a sender waits.
//! A frame that cannot be read (too long, not JSON) ends the process with a reason: the stream cannot
//! be followed any further, and Node starts a new sidecar. A frame cut off by Node closing is the end
//! of the channel like any other.

use std::collections::HashMap;
use std::os::fd::AsRawFd;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::unix::{OwnedReadHalf, OwnedWriteHalf};
use tokio::sync::{OwnedSemaphorePermit, Semaphore, mpsc, oneshot};

use crate::process;

/// What Node answered to one host call
pub type Answer = Result<Value, String>;
/// The answer and the bytes of the frame it came in
type Reply = (Answer, usize);
type Waiting = Arc<Mutex<HashMap<u64, oneshot::Sender<Reply>>>>;
type Queued = (Vec<u8>, Option<OwnedSemaphorePermit>);

/// One frame ready to be sent, so that its size can be counted before it is
pub struct Frame(Vec<u8>);

impl Frame {
    /// Bytes on the socket, the length prefix included
    pub fn len(&self) -> usize {
        self.0.len()
    }
}

/// The sending side, shared by every instance
#[derive(Clone)]
pub struct Link {
    out: mpsc::UnboundedSender<Queued>,
    queued_bytes: Arc<Semaphore>,
    waiting: Waiting,
    next_call: Arc<AtomicU64>,
    max_frame_bytes: usize,
}

fn framed(body: &str) -> Vec<u8> {
    let mut frame = Vec::with_capacity(body.len() + 4);
    frame.extend_from_slice(&(body.len() as u32).to_le_bytes());
    frame.extend_from_slice(body.as_bytes());
    frame
}

impl Link {
    pub fn start(mut socket: OwnedWriteHalf, max_frame_bytes: usize) -> Self {
        let (out, mut queue) = mpsc::unbounded_channel::<Queued>();
        tokio::spawn(async move {
            while let Some((frame, permit)) = queue.recv().await {
                if let Err(error) = socket.write_all(&frame).await {
                    // Nothing would ever be answered again: a parent that only stopped receiving gets
                    // an end with a reason, not a sidecar that stays silent
                    process::cannot_write(socket.as_ref().as_raw_fd(), &error);
                }
                drop(permit);
            }
        });
        Link {
            out,
            queued_bytes: Arc::new(Semaphore::new(max_frame_bytes * 2)),
            waiting: Arc::default(),
            next_call: Arc::default(),
            max_frame_bytes,
        }
    }

    /// `None` when the message is over the largest frame
    pub fn frame(&self, message: &Value) -> Option<Frame> {
        let body = message.to_string();
        (body.len() <= self.max_frame_bytes).then(|| Frame(framed(&body)))
    }

    /// Queues a frame, waiting while too many bytes are unsent. `false` when it cannot be queued.
    pub async fn push(&self, frame: Frame) -> bool {
        let bytes = frame.len().min(self.max_frame_bytes * 2) as u32;
        let Ok(permit) = self.queued_bytes.clone().acquire_many_owned(bytes).await else {
            return false;
        };
        // NOTE: a closed socket ends the process through the reader or the writer
        let _ = self.out.send((frame.0, Some(permit)));
        true
    }

    /// Queues a message; `false` when it is over the largest frame
    pub async fn send(&self, message: &Value) -> bool {
        match self.frame(message) {
            Some(frame) => self.push(frame).await,
            None => false,
        }
    }

    /// For the few small control messages that must not wait (also used while unwinding)
    pub fn send_small(&self, message: &Value) {
        let _ = self.out.send((framed(&message.to_string()), None));
    }

    /// A new call number and the place its answer will arrive at. The number is used once.
    pub fn expect_answer(&self) -> Pending {
        let call = self.next_call.fetch_add(1, Ordering::Relaxed);
        let (sender, receiver) = oneshot::channel();
        self.lock().insert(call, sender);
        Pending {
            link: self.clone(),
            call,
            receiver,
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<u64, oneshot::Sender<Reply>>> {
        self.waiting
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Hands an answer to the call it belongs to; an answer nobody waits for is dropped
    pub fn resolve(&self, call: u64, answer: Answer, frame_bytes: usize) {
        let sender = self.lock().remove(&call);
        if let Some(sender) = sender {
            let _ = sender.send((answer, frame_bytes));
        }
    }
}

/// One host call that has not been answered. Dropping it forgets the number, so that nothing is left
/// behind when the calling instance is aborted.
pub struct Pending {
    link: Link,
    pub call: u64,
    receiver: oneshot::Receiver<Reply>,
}

impl Pending {
    pub async fn answer(mut self) -> Reply {
        (&mut self.receiver)
            .await
            .unwrap_or_else(|_| (Err("the host link closed".into()), 0))
    }
}

impl Drop for Pending {
    fn drop(&mut self) {
        self.link.lock().remove(&self.call);
    }
}

/// The next message and the bytes of its frame; `Ok(None)` when Node closed the connection
pub async fn read_frame(
    socket: &mut OwnedReadHalf,
    max: usize,
) -> anyhow::Result<Option<(Value, usize)>> {
    let mut header = [0; 4];
    if socket.read_exact(&mut header).await.is_err() {
        return Ok(None);
    }
    let length = u32::from_le_bytes(header) as usize;
    anyhow::ensure!(
        length <= max,
        "a frame of {length} bytes is over the limit of {max}"
    );
    let mut body = vec![0; length];
    // Node closing within a frame is the same end as between two (the watcher of the parent sees it too)
    if socket.read_exact(&mut body).await.is_err() {
        return Ok(None);
    }
    Ok(Some((
        serde_json::from_slice(&body)?,
        length + header.len(),
    )))
}
