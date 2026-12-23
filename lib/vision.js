import https from 'node:https';
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export const VISION_LIMIT_PER_HOUR = 6;
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_DIMENSION = 4096;
const MAX_IMAGE_PIXELS = 16 * 1024 * 1024;
const QQ_IMAGE_HOSTS = new Set(['gchat.qpic.cn', 'multimedia.nt.qq.com.cn', 'c2cpicdw.qpic.cn']);
const MEDIA_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

export function trustedImageUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 4096 || /[\u0000-\u001f\u007f\\]/.test(raw)) return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || url.hash || !QQ_IMAGE_HOSTS.has(url.hostname)) return null;
  // The allowlist is the QQ image transport, not arbitrary paths on its hosts.
  if (!/^\/(?:download(?:\/|$)|gchatpic_new\/|offpic_new\/)/.test(url.pathname)) return null;
  return url;
}

export function isPublicIPv4(ip) {
  if (isIP(ip) !== 4) return false;
  const [a,b,c] = ip.split('.').map(Number);
  if (a===0 || a===10 || a===127 || a>=224 || (a===100 && b>=64 && b<=127) || (a===169 && b===254) || (a===172 && b>=16 && b<=31) || (a===192 && (b===168 || (b===0 && (c===0 || c===2)) || (b===88 && c===99))) || (a===198 && (b===18 || b===19 || (b===51 && c===100))) || (a===203 && b===0 && c===113)) return false;
  return true;
}

function imageDimensions(data, mediaType) {
  if (mediaType === 'image/png') {
    if (data.length < 33 || data.readUInt32BE(0)!==0x89504e47 || data.readUInt32BE(4)!==0x0d0a1a0a || data.readUInt32BE(8)!==13 || data.toString('ascii',12,16)!=='IHDR') return null;
    return [data.readUInt32BE(16),data.readUInt32BE(20)];
  }
  if (mediaType === 'image/gif') {
    if (data.length < 13 || !['GIF87a','GIF89a'].includes(data.toString('ascii',0,6))) return null;
    return [data.readUInt16LE(6),data.readUInt16LE(8)];
  }
  if (mediaType === 'image/jpeg') {
    if (data.length < 4 || data[0]!==255 || data[1]!==216) return null;
    let i=2;
    while (i+4<=data.length) {
      if (data[i++]!==255) return null;
      while (i<data.length && data[i]===255) i++;
      if (i>=data.length) return null;
      const marker=data[i++];
      if (marker===0xda || marker===0xd9) return null;
      if (marker===0x01 || (marker>=0xd0 && marker<=0xd7)) continue;
      if (i+2>data.length) return null;
      const len=data.readUInt16BE(i);
      if (len<2 || i+len>data.length) return null;
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
        if (len<8) return null;
        return [data.readUInt16BE(i+5),data.readUInt16BE(i+3)];
      }
      i+=len;
    }
    return null;
  }
  if (mediaType === 'image/webp') {
    if (data.length<30 || data.toString('ascii',0,4)!=='RIFF' || data.toString('ascii',8,12)!=='WEBP') return null;
    const tag=data.toString('ascii',12,16);
    if (tag==='VP8X' && data.length>=30) return [data.readUIntLE(24,3)+1,data.readUIntLE(27,3)+1];
    if (tag==='VP8L' && data[20]===0x2f) {
      const bits=data.readUInt32LE(21);
      return [(bits&0x3fff)+1,((bits>>>14)&0x3fff)+1];
    }
    if (tag==='VP8 ' && data[23]===0x9d && data[24]===1 && data[25]===0x2a) return [data.readUInt16LE(26)&0x3fff,data.readUInt16LE(28)&0x3fff];
  }
  return null;
}

export function validateImage(data, declared) {
  if (!Buffer.isBuffer(data) || data.length===0 || data.length>MAX_IMAGE_BYTES) throw new Error('图片体积超限或为空');
  const normalized=declared?.toLowerCase?.().split(';')[0].trim();
  const candidates=normalized && MEDIA_TYPES.has(normalized) ? [normalized] : !normalized || normalized==='application/octet-stream' ? [...MEDIA_TYPES] : [];
  for (const mediaType of candidates) {
    const dimensions=imageDimensions(data,mediaType);
    if (!dimensions) continue;
    const [width,height]=dimensions;
    if (width<1 || height<1 || width>MAX_IMAGE_DIMENSION || height>MAX_IMAGE_DIMENSION || width*height>MAX_IMAGE_PIXELS) throw new Error('图片尺寸超限');
    // DSH attachment admission additionally performs authoritative full decode before persistence.
    return { data,mediaType };
  }
  throw new Error('不支持或无法验证图片格式');
}

export function decodeInlineImage(value) {
  if (typeof value!=='string' || value.length>Math.ceil(MAX_IMAGE_BYTES/3)*4+100) throw new Error('内联图片缺失或超限');
  let raw=value, declared;
  const prefix=/^data:(image\/(?:png|jpeg|gif|webp));base64,/i.exec(value);
  if (prefix) { declared=prefix[1];raw=value.slice(prefix[0].length); }
  else if (value.startsWith('base64://')) raw=value.slice(9);
  if (!raw || raw.length%4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) throw new Error('内联图片编码无效');
  const data=Buffer.from(raw,'base64');
  if (data.toString('base64')!==raw) throw new Error('内联图片编码无效');
  return validateImage(data,declared);
}

function withAbort(promise,signal) {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(signal.reason);
    signal.addEventListener('abort',abort,{once:true});
    Promise.resolve(promise).then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
  });
}

/** TLS verification remains on; pin the checked public IPv4 to the only request.
 * No proxy, redirects, credentials, file reads, or arbitrary URL fetches. */
export async function fetchQqImage(raw,{signal,dns=dnsLookup,request=https.request}={}) {
  const url=trustedImageUrl(raw);
  if (!url) throw new Error('不支持非 QQ 图片来源');
  const timeout=new AbortController();
  const timer=setTimeout(()=>timeout.abort(new Error('图片下载超时')),5000);
  const combined=signal ? AbortSignal.any([signal,timeout.signal]) : timeout.signal;
  try {
    const addresses=await withAbort(dns(url.hostname,{family:4,all:true}),combined);
    if (!Array.isArray(addresses) || addresses.length===0 || addresses.some(x=>!isPublicIPv4(x.address))) throw new Error('图片服务器地址不安全');
    const address=addresses[0].address;
    return await new Promise((resolve,reject)=>{
      const req=request({hostname:url.hostname,port:443,path:url.pathname+url.search,method:'GET',family:4,servername:url.hostname,agent:false,signal:combined,
        lookup:(_host,options,callback)=>options?.all ? callback(null,[{address,family:4}]) : callback(null,address,4),
        headers:{Accept:'image/png,image/jpeg,image/webp,image/gif'},
      },response=>{
        if (response.statusCode!==200) { response.destroy();reject(new Error('图片服务器未返回成功状态'));return; }
        const rawLength=response.headers['content-length'];
        if (rawLength!==undefined && (!/^\d+$/.test(String(rawLength)) || Number(rawLength)>MAX_IMAGE_BYTES)) { response.destroy();reject(new Error('图片体积超限'));return; }
        let size=0;
        const chunks=[];
        response.on('error',()=>reject(new Error('图片数据读取失败')));
        response.on('aborted',()=>reject(new Error('图片下载中断')));
        response.on('data',chunk=>{
          size+=chunk.length;
          if (size>MAX_IMAGE_BYTES) { response.destroy();reject(new Error('图片体积超限'));return; }
          chunks.push(chunk);
        });
        response.on('end',()=>{
          if (size>MAX_IMAGE_BYTES) return;
          try { resolve(validateImage(Buffer.concat(chunks,size),response.headers['content-type'])); }
          catch(error) { reject(error); }
        });
      });
      req.on('error',()=>reject(new Error('图片下载失败或已取消')));
      req.end();
    });
  } finally { clearTimeout(timer); }
}

export async function loadTargetImage(ref,{signal,client,fetchImage=fetchQqImage}={}) {
  if (signal?.aborted) throw new Error('图片处理已取消');
  if (ref?.inline) return decodeInlineImage(ref.inline);
  if (ref?.url && trustedImageUrl(ref.url)) return fetchImage(ref.url,{signal});
  // Reject user-supplied paths and URLs; ask NapCat only for a bounded opaque
  // image identifier carried in the current message.
  if (ref?.fileId && /^[A-Za-z0-9_-]{1,200}(?:\.(?:jpg|jpeg|png|gif|webp))?$/i.test(ref.fileId) && client?.getImage) {
    const data=await client.getImage(ref.fileId,{signal});
    if (signal?.aborted) throw new Error('图片处理已取消');
    if (typeof data?.base64==='string') return decodeInlineImage(data.base64);
    if (trustedImageUrl(data?.url)) return fetchImage(data.url,{signal});
  }
  throw new Error('无法安全读取当前目标图片');
}
