import { apiUrl, canvasFetch } from '../../api/client.js';
import { bearer } from '../../state/authSession.js';

/** Reads an image for an agent turn; canvas media needs the viewer's token. */
export async function loadAgentImageBlob(url, token) {
  if (/^(?:data|blob):/i.test(url)) return (await fetch(url)).blob();
  const address = new URL(apiUrl(url));
  const internal = address.origin === new URL(apiUrl('/')).origin;
  const response = internal
    ? await canvasFetch(address, { headers: token ? { Authorization: bearer(token) } : {} })
    : await fetch(address, { mode: 'cors', credentials: 'omit' });
  if (!response.ok) throw new Error('이미지를 불러오지 못했습니다.');
  return response.blob();
}
