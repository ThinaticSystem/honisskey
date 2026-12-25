//! Frames on the socket to Node: u32 little-endian length, then that many bytes of JSON.
//! JSON because Node parses it natively and the payloads are small; `u64` travels as `{"$u64":"…"}`
//! (Node turns it into a BigInt) and `option::none` as `null` (Node turns it into `undefined`).
//!
//! Both directions have a largest frame. What waits to be sent is bounded in bytes: a sender waits.
//! A frame that cannot be read (too long, cut off, not JSON) ends the process: the stream cannot be
//! followed any further, and Node starts a new sidecar.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::unix::{OwnedReadHalf, OwnedWriteHalf};
use tokio::sync::{OwnedSemaphorePermit, Semaphore, mpsc, oneshot};

type Waiting = Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>>;
type Frame = (Vec<u8>, Option<OwnedSemaphorePermit>);

/// The sending side, shared by every instance
#[derive(Clone)]
pub struct Link {
    out: mpsc::UnboundedSender<Frame>,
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
        let (out, mut queue) = mpsc::unbounded_channel::<Frame>();
        tokio::spawn(async move {
            while let Some((frame, permit)) = queue.recv().await {
                if socket.write_all(&frame).await.is_err() {
                    break;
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

    /// Queues a frame, waiting while too many bytes are unsent. `false` when it is over the limit.
    pub async fn send(&self, message: &Value) -> bool {
        let body = message.to_string();
        if body.len() > self.max_frame_bytes {
            return false;
        }
        let frame = framed(&body);
        drop(body);
        let bytes = frame.len().min(self.max_frame_bytes * 2) as u32;
        let Ok(permit) = self.queued_bytes.clone().acquire_many_owned(bytes).await else {
            return false;
        };
        // NOTE: a closed socket ends the process through the reader
        let _ = self.out.send((frame, Some(permit)));
        true
    }

    /// For the few small control messages that must not wait (also used while unwinding)
    pub fn send_small(&self, message: &Value) {
        let _ = self.out.send((framed(&message.to_string()), None));
    }

    /// Sends a host call and waits for Node's answer. Only the calling instance waits.
    pub async fn host_call(&self, mut message: Value) -> Result<Value, String> {
        let call = self.next_call.fetch_add(1, Ordering::Relaxed);
        let (sender, receiver) = oneshot::channel();
        message["t"] = json!("host");
        message["call"] = json!(call);
        self.lock().insert(call, sender);
        // Removes the entry also when the calling instance is aborted
        let _waiting = Forget(self, call);
        if !self.send(&message).await {
            return Err("the call to the host is too large".into());
        }
        drop(message);
        receiver
            .await
            .unwrap_or_else(|_| Err("the host link closed".into()))
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<u64, oneshot::Sender<Result<Value, String>>>> {
        self.waiting
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn resolve(&self, call: u64, answer: Result<Value, String>) {
        let sender = self.lock().remove(&call);
        if let Some(sender) = sender {
            let _ = sender.send(answer);
        }
    }
}

struct Forget<'a>(&'a Link, u64);

impl Drop for Forget<'_> {
    fn drop(&mut self) {
        self.0.lock().remove(&self.1);
    }
}

/// `Ok(None)` when Node closed the connection between two frames
pub async fn read_frame(socket: &mut OwnedReadHalf, max: usize) -> anyhow::Result<Option<Value>> {
    let mut header = [0; 4];
    if socket.read_exact(&mut header).await.is_err() {
        return Ok(None);
    }
    let length = u32::from_le_bytes(header) as usize;
    anyhow::ensure!(length <= max, "a frame of {length} bytes is over the limit of {max}");
    let mut body = vec![0; length];
    socket.read_exact(&mut body).await?;
    Ok(Some(serde_json::from_slice(&body)?))
}
