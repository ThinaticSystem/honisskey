// Test plugin that tries to go around `http-out` with a raw TCP socket.
import { instanceNetwork } from 'wasi:sockets/instance-network@0.2.10';
import { createTcpSocket } from 'wasi:sockets/tcp-create-socket@0.2.10';

export const handler = {
	init(): void {},
	handleRequest(_endpoint: string, _callerId: string | undefined, params: string): string {
		const { port } = JSON.parse(params) as { port: number };
		try {
			const socket = createTcpSocket('ipv4');
			socket.startConnect(instanceNetwork(), { tag: 'ipv4', val: { port, address: [127, 0, 0, 1] } });
			socket.subscribe().block();
			const [, output] = socket.finishConnect();
			output.blockingWriteAndFlush(new TextEncoder().encode('GET /raw HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n'));
			return JSON.stringify({ ok: true });
		} catch (error) {
			return JSON.stringify({ ok: false, error: String((error as { payload?: unknown }).payload ?? error) });
		}
	},
	onEvent(): void {},
	onTimer(): void {},
	shutdown(): void {},
};
