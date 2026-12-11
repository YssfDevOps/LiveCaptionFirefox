// Motor falso para tests/e2e.mjs: Firefox lo lanza como native host y reenvía los mensajes
// a la prueba por TCP local (una línea JSON por mensaje).
import { connect } from 'node:net';

const socket = connect(Number(process.env.LC_FAKE_PORT), '127.0.0.1');
let pending = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  pending = Buffer.concat([pending, chunk]);
  while (pending.length >= 4 && pending.length >= 4 + pending.readUInt32LE(0)) {
    const length = pending.readUInt32LE(0);
    socket.write(`${pending.subarray(4, 4 + length).toString()}\n`);
    pending = pending.subarray(4 + length);
  }
});
let lines = '';
socket.on('data', (chunk) => {
  lines += chunk;
  let end;
  while ((end = lines.indexOf('\n')) >= 0) {
    const body = Buffer.from(lines.slice(0, end));
    lines = lines.slice(end + 1);
    const header = Buffer.alloc(4);
    header.writeUInt32LE(body.length);
    process.stdout.write(Buffer.concat([header, body]));
  }
});
socket.on('close', () => process.exit(0));
socket.on('error', () => process.exit(0));
process.stdin.on('end', () => process.exit(0));
