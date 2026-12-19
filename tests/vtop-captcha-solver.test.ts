import {describe,expect,it} from 'vitest';
import {createCanvas} from 'canvas';
import {solveCaptcha} from '../src/connectors/vtop/vtopCaptchaSolver.js';

function solidImage(width:number,height:number,color:string) {
  const canvas=createCanvas(width,height),ctx=canvas.getContext('2d');
  ctx.fillStyle=color;ctx.fillRect(0,0,width,height);
  return canvas.toDataURL('image/png');
}

describe('VTOP retry image validation (synthetic only)',()=>{
  it('rejects an external image address, malformed input and oversized payload',async()=>{
    for(const value of ['https://example.com/image.png','data:image/png;base64,!','data:image/png;base64,'+'A'.repeat(800000)]) {
      await expect(solveCaptcha(value)).rejects.toThrow('CAPTCHA_INVALID_IMAGE');
    }
  });
  it('rejects images whose geometry cannot match the trained input',async()=>{
    await expect(solveCaptcha(solidImage(100,40,'white'))).rejects.toThrow('CAPTCHA_UNSUPPORTED_DIMENSIONS');
    await expect(solveCaptcha(solidImage(200,20,'white'))).rejects.toThrow('CAPTCHA_UNSUPPORTED_DIMENSIONS');
  });
  it('does not return guessed characters for empty, uniformly colored, or scaled empty images',async()=>{
    for(const image of [solidImage(200,40,'white'),solidImage(200,40,'red'),solidImage(400,80,'white')]) {
      await expect(solveCaptcha(image)).rejects.toThrow('CAPTCHA_NOT_RECOGNIZED');
    }
  });
});
