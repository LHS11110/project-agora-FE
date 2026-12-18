/** An uncompressed tar archive of text files under `folder`, as `docker build -` and tar read it. */
export function tarFile(files, folder = '') {
  const encoder = new TextEncoder(), blocks = [];
  const entry = (name, data, type = '0') => {
    const header = new Uint8Array(512), bytes = encoder.encode(name);
    const put = (text, at) => header.set(encoder.encode(text), at);
    header.set(bytes.subarray(0, 100), 0);
    put('0000644\0', 100); put('0000000\0', 108); put('0000000\0', 116);
    put(`${data.length.toString(8).padStart(11, '0')}\0`, 124); put(`${Math.floor(Date.now() / 1000).toString(8).padStart(11, '0')}\0`, 136);
    put('        ', 148); put(type, 156); put('ustar\0' + '00', 257);
    put(`${header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148);
    blocks.push(header, data, new Uint8Array((512 - data.length % 512) % 512));
  };
  for (const [path, text] of Object.entries(files)) {
    const name = `${folder ? `${folder}/` : ''}${path}`;
    // A pax record carries names that are long or not ASCII.
    if (encoder.encode(name).length > 99 || /[^\x20-\x7e]/.test(name)) {
      const body = ` path=${name}\n`, size = encoder.encode(body).length;
      let length = size + 1;
      while (length !== size + String(length).length) length = size + String(length).length;
      entry('pax', encoder.encode(`${length}${body}`), 'x');
    }
    entry(name, encoder.encode(text));
  }
  blocks.push(new Uint8Array(1024));
  return new Blob(blocks, { type: 'application/x-tar' });
}
