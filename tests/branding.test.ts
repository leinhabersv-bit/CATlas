import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {inflateSync} from 'node:zlib';
const read=(p:string)=>readFileSync(p,'utf8');
describe('CATlas branding assets',()=>{
  it('uses one current icon across the manifest, header, intro and notifications',()=>{
    const m=JSON.parse(read('pwa/manifest.webmanifest'));
    expect(m.id).toBe('/');
    expect(m.icons.map((i:{src:string})=>i.src)).toEqual(['/icons/catlas-atlas-192.png','/icons/catlas-atlas-512.png']);
    for(const p of ['index.html','public/index.html'])expect(read(p)).toContain('/icons/catlas-atlas-192.png');
    for(const p of ['index.html','public/index.html','src/ui/App.tsx','src/ui/screens/LandingScreen.tsx','pwa/catlas-intro.html'])expect(read(p)).toContain('/icons/catlas-atlas-192.png');
    expect(read('scripts/offline-worker.js')).toContain('/icons/catlas-atlas-192.png');
    expect(read('pwa/icons/catlas.svg')).toBe(read('pwa/icons/catlas-atlas.svg'));
  });
  it('contains valid lossless raster icons in every required size and legacy alias',()=>{
    for(const size of [32,180,192,512]){
      const p=readFileSync('pwa/icons/catlas-atlas-'+size+'.png');
      expect(p.subarray(0,8)).toEqual(Buffer.from([137,80,78,71,13,10,26,10]));
      expect(p.readUInt32BE(16)).toBe(size);expect(p.readUInt32BE(20)).toBe(size);
      const data:Buffer[]=[];for(let i=8;i<p.length;){const n=p.readUInt32BE(i);if(p.toString('ascii',i+4,i+8)==='IDAT')data.push(p.subarray(i+8,i+8+n));i+=12+n;}
      const raw=inflateSync(Buffer.concat(data));expect(raw.length).toBe(size*(size*3+1));
      for(const alias of ['catlas','catalystcc'])expect(readFileSync('pwa/icons/'+alias+'-'+size+'.png').equals(p)).toBe(true);
    }
  });
  it('uses the cinematic GIF intro clip and posts completion',()=>{
    const intro=read('pwa/catlas-intro.html');
    expect(intro).toContain('/intro-clip.gif');
    expect(intro).toContain('/icons/catlas-atlas-192.png');
    expect(intro).toContain('catlas-intro-complete');
    expect(readFileSync('pwa/intro-clip.gif').subarray(0,6).toString('ascii')).toBe('GIF89a');
  });
  it('uses a dark #05061a boot canvas without the purple splash screen in index.html',()=>{
    const html=read('index.html');
    expect(html).not.toContain('catlas-boot');
    expect(html).toContain('background:#05061a');
    expect(html).toContain('<link rel="preload" as="image" href="/intro-clip.gif" />');
    expect(html).toContain('<div id="root"></div>');
  });
});

describe('Classroom guide and workspace layout',()=>{
  it('uses the classroom buddy portrait instead of the old toothless assets',()=>{
    const s=read('src/ui/screens/RoomsScreen.tsx');
    expect(s).toContain('classroom-buddy.jpg');expect(s).toContain('width={590} height={428}');
    expect(s).toContain('classroom-tips-copy');expect(s).not.toContain('toothless-classroom.webp');expect(s).not.toContain('toothless-tips.webp');
    const b=readFileSync('src/ui/assets/classroom-buddy.jpg');
    expect(b.subarray(0,3)).toEqual(Buffer.from([0xff,0xd8,0xff]));
  });
  it('keeps classroom actions and shared workspace responsive',()=>{
    expect(read('src/ui/workspace.css')).toContain('.classroom-tips-portrait');
    expect(read('src/ui/catlas.css')).toContain('.workspace-footer:empty');
    expect(read('src/ui/App.tsx')).toContain("page==='settings' && isAuthenticated");
  });
});
