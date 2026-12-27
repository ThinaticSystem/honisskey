// Types of the host imports, matching ../wit/world.wit (hand written; not generated).
declare module 'honi:plugin-host/kv@0.2.0' {
	export function get(key: string): string | undefined;
	export function set(key: string, value: string, ttlMs: bigint | undefined, onlyIfAbsent: boolean): boolean;
	const remove: (keys: string[]) => number;
	export { remove as delete };
	export function expire(key: string, ttlMs: bigint): boolean;
}
declare module 'honi:plugin-host/scored-index@0.2.0' {
	export type Bound = { tag: 'unbounded' } | { tag: 'inclusive' | 'exclusive'; val: number };
	export function add(index: string, score: number, member: string): void;
	export function remove(index: string, members: string[]): number;
	export function count(index: string, min: Bound, max: Bound): number;
	export function range(index: string, min: Bound, max: Bound, descending: boolean, offset: number, limit: number | undefined): string[];
	export function removeRange(index: string, min: Bound, max: Bound): number;
}
declare module 'honi:plugin-host/events@0.2.0' {
	export function sendToUser(userId: string, eventType: string, body: string): void;
	export function publish(channel: string, eventType: string, body: string, subjectUserId: string | undefined): void;
	export function publishTo(userId: string, channel: string, eventType: string, body: string, subjectUserId: string | undefined): void;
}
declare module 'honi:plugin-host/users@0.2.0' {
	export function exists(userId: string): boolean;
	export function visibleToCaller(userIds: string[], excludeMuted: boolean): string[];
	/** At most 100 ids in one call: a call with more throws */
	export function getLite(userIds: string[]): string[];
}
declare module 'honi:plugin-host/policies@0.2.0' {
	export function getOfCaller(name: string): string;
}
declare module 'honi:plugin-host/config@0.2.0' {
	export function get(): string;
	export function isSet(path: string): boolean;
	export function isEnabled(): boolean;
}
declare module 'honi:plugin-host/user-settings@0.2.0' {
	export function get(userId: string): string;
}
declare module 'honi:plugin-host/moderation@0.2.0' {
	export function log(logType: string, targetUserId: string | undefined, info: string): void;
}
declare module 'honi:plugin-host/http-out@0.2.0' {
	export function send(method: string, url: string, headers: { name: string; value: string }[], body: string | undefined): { status: number; body: string };
}
declare module 'honi:plugin-host/logger@0.2.0' {
	export function write(level: 'debug' | 'info' | 'warn' | 'error', message: string, attributes: string | undefined): void;
}
