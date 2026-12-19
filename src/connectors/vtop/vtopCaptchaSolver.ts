import { bitmaps } from './bitmaps.js';
import { createCanvas, loadImage } from 'canvas';

const WIDTH = 200, HEIGHT = 40;
const LABELS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CHAR_COUNT = 6;
const MIN_CONFIDENCE = 0.45;
const MIN_MARGIN = 0.10;
const MAX_IMAGE_BYTES = 512 * 1024;

// The original weights were trained on fixed-size saturation crops. Maintain
// that feature space and reject inputs that cannot be represented faithfully.
function getImageBlocks(data: Uint8ClampedArray): number[][] {
  const saturation = new Uint8Array(WIDTH * HEIGHT);
  for (let i = 0; i < saturation.length; i++) {
    const r = data[i*4]!, g = data[i*4+1]!, b = data[i*4+2]!;
    const max = Math.max(r,g,b), min = Math.min(r,g,b);
    saturation[i] = max === 0 ? 0 : Math.round((max-min)*255/max);
  }
  return Array.from({length:CHAR_COUNT}, (_,i) => {
    const x1=(i+1)*25+2, x2=(i+2)*25+1;
    const y1=8+5*(i%2), y2=35-5*((i+1)%2);
    const result:number[]=[];
    for(let y=y1;y<y2;y++) for(let x=x1;x<x2;x++) result.push(saturation[y*WIDTH+x]!);
    return result;
  });
}

function classify(block: number[]): string {
  if (block.length !== bitmaps.weights.length || Math.max(...block)-Math.min(...block)<8) {
    throw new Error('CAPTCHA_NOT_RECOGNIZED');
  }
  const mean=block.reduce((sum,pixel)=>sum+pixel,0)/block.length;
  const logits=bitmaps.biases.slice();
  let ink=0;
  for(let i=0;i<block.length;i++) {
    if(block[i]!<=mean)continue;
    ink++;
    for(let j=0;j<logits.length;j++) logits[j]!+=bitmaps.weights[i]![j]!;
  }
  if(ink<5 || ink>block.length-5 || logits.length!==LABELS.length || logits.some(v=>!Number.isFinite(v))) {
    throw new Error('CAPTCHA_NOT_RECOGNIZED');
  }
  // Stable softmax avoids exponential overflow; confidence is only an
  // abstention heuristic, not a calibrated probability of correctness.
  const max=Math.max(...logits);
  const exps=logits.map(v=>Math.exp(v-max));
  const total=exps.reduce((sum,v)=>sum+v,0);
  const ranked=exps.map((v,index)=>({index,p:v/total})).sort((a,b)=>b.p-a.p);
  const best=ranked[0]!, second=ranked[1]!;
  if(best.p<MIN_CONFIDENCE || best.p-second.p<MIN_MARGIN)throw new Error('CAPTCHA_NOT_RECOGNIZED');
  return LABELS[best.index]!;
}

export async function solveCaptcha(dataUrl:string):Promise<string> {
  // Accept only the in-band image from the existing VTOP challenge; do not
  // allow a decoder to fetch URLs or read arbitrary files.
  const match=/^data:image\/(?:png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(dataUrl);
  if(!match || match[1]!.length>Math.ceil(MAX_IMAGE_BYTES*4/3)+4)throw new Error('CAPTCHA_INVALID_IMAGE');
  const bytes=Buffer.from(match[1]!,'base64');
  if(bytes.length===0 || bytes.length>MAX_IMAGE_BYTES)throw new Error('CAPTCHA_INVALID_IMAGE');
  const image=await loadImage(bytes);
  if(image.width<WIDTH || image.height<HEIGHT || image.width>WIDTH*4 || image.height>HEIGHT*4 || image.width/image.height!==WIDTH/HEIGHT) {
    throw new Error('CAPTCHA_UNSUPPORTED_DIMENSIONS');
  }
  const canvas=createCanvas(WIDTH,HEIGHT), ctx=canvas.getContext('2d');
  ctx.fillStyle='#ffffff';ctx.fillRect(0,0,WIDTH,HEIGHT);
  ctx.drawImage(image,0,0,WIDTH,HEIGHT);
  const {data}=ctx.getImageData(0,0,WIDTH,HEIGHT);
  return getImageBlocks(data).map(classify).join('');
}
