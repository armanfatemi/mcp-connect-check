// A DNS server for tests. It answers A queries from a list; for any other name
// it says "no such name", and for a name listed as null it says nothing.
import dgram from 'node:dgram';

export async function fakeDnsServer(names: Record<string, string[] | null>) {
  const asked: string[] = [];
  const socket = dgram.createSocket('udp4');
  socket.on('message', (q, from) => {
    const labels: string[] = [];
    let at = 12;
    for (; q[at]; at += q[at] + 1) labels.push(q.toString('latin1', at + 1, at + 1 + q[at]));
    const question = q.subarray(12, at + 5);
    const name = labels.join('.').toLowerCase();
    asked.push(name);
    const known = Object.hasOwn(names, name) ? names[name] : undefined;
    if (known === null) return;
    const answers = q.readUInt16BE(at + 1) === 1 ? (known ?? []) : [];
    const head = Buffer.alloc(12);
    q.copy(head, 0, 0, 2);
    head.writeUInt16BE(known ? 0x8180 : 0x8183, 2);
    head.writeUInt16BE(1, 4);
    head.writeUInt16BE(answers.length, 6);
    // Each answer: the name (a pointer to the question), A, IN, 60 s, 4 bytes.
    const rows = answers.map((ip) => Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, ...ip.split('.').map(Number)]));
    socket.send(Buffer.concat([head, question, ...rows]), from.port, from.address);
  });
  await new Promise<void>((r) => socket.bind(0, '127.0.0.1', r));
  socket.unref();
  return { server: `127.0.0.1:${socket.address().port}`, asked, close: () => socket.close() };
}
