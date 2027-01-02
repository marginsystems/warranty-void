import * as THREE from 'three';
import { REMIX } from '../remix.config.ts';

export interface PbrTextureSet {
  map: THREE.DataTexture;
  bumpMap: THREE.DataTexture;
  roughnessMap?: THREE.DataTexture;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function releaseCanvas(c: HTMLCanvasElement): void {
  c.width = 0;
  c.height = 0;
}

function configureDataTexture(
  tex: THREE.DataTexture,
  srgb: boolean,
  repX: number,
  repY: number,
  clamp = false,
): THREE.DataTexture {
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.repeat.set(repX, repY);
  tex.anisotropy = clamp ? 1 : 8;
  tex.flipY = true;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

/** Extracts pixels from a 2D canvas into an RGBA DataTexture and immediately zeroes the canvas backing store. */
export function canvasToDataTexture(
  c: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  srgb = true,
  repX = 1,
  repY = 1,
  clamp = false,
): THREE.DataTexture {
  const w = c.width;
  const h = c.height;
  const src = ctx.getImageData(0, 0, w, h).data;
  const data = new Uint8Array(src.buffer, src.byteOffset, src.byteLength);
  releaseCanvas(c);
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  return configureDataTexture(tex, srgb, repX, repY, clamp);
}

/** Packs a standalone grayscale bump map into a 1-channel RedFormat DataTexture and releases the canvas. */
function canvasToRedDataTexture(
  c: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  repX = 1,
  repY = 1,
): THREE.DataTexture {
  const w = c.width;
  const h = c.height;
  const src = ctx.getImageData(0, 0, w, h).data;
  const pxCount = w * h;
  const data = new Uint8Array(pxCount);
  for (let i = 0; i < pxCount; i++) {
    data[i] = src[i * 4];
  }
  releaseCanvas(c);
  const tex = new THREE.DataTexture(data, w, h, THREE.RedFormat, THREE.UnsignedByteType);
  return configureDataTexture(tex, false, repX, repY);
}

/**
 * Packs paired grayscale bump (R -> bumpMap.x) and roughness (G -> roughnessMap.g)
 * into a single 2-channel RGFormat DataTexture (4x smaller than two RGBA textures)
 * and releases both temporary canvas backing stores.
 */
function canvasesToRgDataTexture(
  bc: HTMLCanvasElement,
  bctx: CanvasRenderingContext2D,
  rc: HTMLCanvasElement,
  rctx: CanvasRenderingContext2D,
  repX = 1,
  repY = 1,
): THREE.DataTexture {
  const w = bc.width;
  const h = bc.height;
  const bSrc = bctx.getImageData(0, 0, w, h).data;
  const rSrc = rctx.getImageData(0, 0, w, h).data;
  const pxCount = w * h;
  const data = new Uint8Array(pxCount * 2);
  for (let i = 0; i < pxCount; i++) {
    const s = i * 4;
    const d = i * 2;
    data[d] = bSrc[s];
    data[d + 1] = rSrc[s + 1];
  }
  releaseCanvas(bc);
  releaseCanvas(rc);
  const tex = new THREE.DataTexture(data, w, h, THREE.RGFormat, THREE.UnsignedByteType);
  return configureDataTexture(tex, false, repX, repY);
}

/** Diamond-knurled anodized matte-black metal with metallic micro-scratches. */
export function createKnurledMetalPbr(): PbrTextureSet {
  const [ac, actx] = makeCanvas(512, 512);
  const [bc, bctx] = makeCanvas(512, 512);
  const [rc, rctx] = makeCanvas(512, 512);

  actx.fillStyle = '#1b1e23';
  actx.fillRect(0, 0, 512, 512);
  bctx.fillStyle = '#505050';
  bctx.fillRect(0, 0, 512, 512);
  rctx.fillStyle = '#7c7c7c';
  rctx.fillRect(0, 0, 512, 512);

  // Crisp diamond knurling grid
  const step = 16;
  for (let y = 0; y < 512; y += step) {
    for (let x = 0; x < 512; x += step) {
      const cx = x + step * 0.5;
      const cy = y + step * 0.5;
      bctx.fillStyle = '#e0e0e0';
      bctx.beginPath();
      bctx.moveTo(cx, y + 2);
      bctx.lineTo(x + step - 2, cy);
      bctx.lineTo(cx, y + step - 2);
      bctx.lineTo(x + 2, cy);
      bctx.closePath();
      bctx.fill();

      actx.fillStyle = (x + y) % 32 === 0 ? '#272b32' : '#20242a';
      actx.beginPath();
      actx.moveTo(cx, y + 3);
      actx.lineTo(x + step - 3, cy);
      actx.lineTo(cx, y + step - 3);
      actx.lineTo(x + 3, cy);
      actx.closePath();
      actx.fill();
    }
  }

  // Edge scuff wear scratches
  for (let i = 0; i < 65; i++) {
    const sx = Math.random() * 512;
    const sy = Math.random() * 512;
    const len = 10 + Math.random() * 48;
    const ang = (Math.random() - 0.5) * 0.6;
    actx.strokeStyle = 'rgba(130, 140, 152, 0.25)';
    actx.lineWidth = 1;
    actx.beginPath();
    actx.moveTo(sx, sy);
    actx.lineTo(sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
    actx.stroke();

    rctx.strokeStyle = '#383838';
    rctx.beginPath();
    rctx.moveTo(sx, sy);
    rctx.lineTo(sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
    rctx.stroke();
  }

  const br = canvasesToRgDataTexture(bc, bctx, rc, rctx, 2, 2);
  return {
    map: canvasToDataTexture(ac, actx, true, 2, 2),
    bumpMap: br,
    roughnessMap: br,
  };
}

/** Scuffed safety-yellow industrial paint with diagonal hazard tape stripes. */
export function createSafetyYellowHazardPbr(): PbrTextureSet {
  const [ac, actx] = makeCanvas(512, 256);
  const [bc, bctx] = makeCanvas(512, 256);
  const [rc, rctx] = makeCanvas(512, 256);

  actx.fillStyle = '#dba016';
  actx.fillRect(0, 0, 512, 256);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, 512, 256);
  rctx.fillStyle = '#707070';
  rctx.fillRect(0, 0, 512, 256);

  // Diagonal black contractor hazard stripes across central band
  actx.fillStyle = '#18181a';
  rctx.fillStyle = '#9a9a9a';
  for (let x = -256; x < 768; x += 48) {
    actx.beginPath();
    actx.moveTo(x, 78);
    actx.lineTo(x + 24, 78);
    actx.lineTo(x + 68, 178);
    actx.lineTo(x + 44, 178);
    actx.closePath();
    actx.fill();

    rctx.beginPath();
    rctx.moveTo(x, 78);
    rctx.lineTo(x + 24, 78);
    rctx.lineTo(x + 68, 178);
    rctx.lineTo(x + 44, 178);
    rctx.closePath();
    rctx.fill();
  }

  // Painted metal chips & oily contractor smudges
  for (let i = 0; i < 120; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 256;
    const r = 1 + Math.random() * 4;
    actx.fillStyle = i % 3 === 0 ? 'rgba(30,26,22,0.34)' : 'rgba(185,180,170,0.42)';
    actx.fillRect(x, y, r * 2.2, r);
    bctx.fillStyle = i % 3 === 0 ? '#585858' : '#b2b2b2';
    bctx.fillRect(x, y, r * 2.2, r);
  }

  const br = canvasesToRgDataTexture(bc, bctx, rc, rctx, 1, 1);
  return {
    map: canvasToDataTexture(ac, actx, true, 1, 1),
    bumpMap: br,
    roughnessMap: br,
  };
}

/** Brushed blued-steel gunmetal for shotgun & revolver barrels. */
export function createBluedSteelPbr(): PbrTextureSet {
  const [ac, actx] = makeCanvas(512, 512);
  const [bc, bctx] = makeCanvas(512, 512);
  const [rc, rctx] = makeCanvas(512, 512);

  const grad = actx.createLinearGradient(0, 0, 512, 0);
  grad.addColorStop(0, '#232933');
  grad.addColorStop(0.5, '#333b48');
  grad.addColorStop(1, '#202630');
  actx.fillStyle = grad;
  actx.fillRect(0, 0, 512, 512);

  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, 512, 512);
  rctx.fillStyle = '#5c5c5c';
  rctx.fillRect(0, 0, 512, 512);

  // Longitudinal brushed machining striations
  for (let i = 0; i < 420; i++) {
    const x = Math.random() * 512;
    const alpha = 0.04 + Math.random() * 0.09;
    actx.strokeStyle = i % 2 === 0 ? `rgba(140,160,185,${alpha})` : `rgba(10,12,16,${alpha})`;
    actx.lineWidth = 1 + Math.random() * 1.5;
    actx.beginPath();
    actx.moveTo(x, 0);
    actx.lineTo(x + (Math.random() - 0.5) * 3, 512);
    actx.stroke();

    bctx.strokeStyle = i % 2 === 0 ? '#959595' : '#6c6c6c';
    bctx.beginPath();
    bctx.moveTo(x, 0);
    bctx.lineTo(x, 512);
    bctx.stroke();

    rctx.strokeStyle = i % 2 === 0 ? '#484848' : '#707070';
    rctx.beginPath();
    rctx.moveTo(x, 0);
    rctx.lineTo(x, 512);
    rctx.stroke();
  }

  const br = canvasesToRgDataTexture(bc, bctx, rc, rctx, 1, 2);
  return {
    map: canvasToDataTexture(ac, actx, true, 1, 2),
    bumpMap: br,
    roughnessMap: br,
  };
}

/** Weathered oiled walnut woodgrain for shotgun stock, forend, and revolver grip. */
let cachedWalnutPbr: PbrTextureSet | null = null;

/** Clears and disposes module-cached procedural PBR textures during renderer teardown. */
export function clearPbrTextureCache(): void {
  if (!cachedWalnutPbr) return;
  const cached = cachedWalnutPbr;
  cachedWalnutPbr = null;
  cached.map.dispose();
  cached.bumpMap.dispose();
  if (cached.roughnessMap && cached.roughnessMap !== cached.bumpMap) {
    cached.roughnessMap.dispose();
  }
}
export function createWalnutWoodPbr(): PbrTextureSet {
  if (cachedWalnutPbr) return cachedWalnutPbr;
  const [ac, actx] = makeCanvas(512, 512);
  const [bc, bctx] = makeCanvas(512, 512);
  const [rc, rctx] = makeCanvas(512, 512);

  actx.fillStyle = '#4e2b17';
  actx.fillRect(0, 0, 512, 512);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, 512, 512);
  rctx.fillStyle = '#888888';
  rctx.fillRect(0, 0, 512, 512);

  // Flowing dark/amber wood grain rings
  for (let y = 0; y < 512; y += 2) {
    const wave = Math.sin(y * 0.045) * 16 + Math.cos(y * 0.11) * 5;
    const tone = Math.sin(y * 0.14 + wave * 0.12);
    actx.strokeStyle = tone > 0 ? 'rgba(112, 66, 34, 0.45)' : 'rgba(34, 17, 9, 0.55)';
    actx.lineWidth = 2.2;
    actx.beginPath();
    actx.moveTo(0, y);
    actx.bezierCurveTo(170, y + wave, 340, y - wave, 512, y);
    actx.stroke();

    bctx.strokeStyle = tone > 0 ? '#969696' : '#646464';
    bctx.beginPath();
    bctx.moveTo(0, y);
    bctx.bezierCurveTo(170, y + wave, 340, y - wave, 512, y);
    bctx.stroke();
  }

  const br = canvasesToRgDataTexture(bc, bctx, rc, rctx, 1, 1);
  cachedWalnutPbr = {
    map: canvasToDataTexture(ac, actx, true, 1, 1),
    bumpMap: br,
    roughnessMap: br,
  };
  return cachedWalnutPbr;
}

/** Pebbled glossy vulcanized latex yellow rubber for Tactical Rubber Chicken. */
export function createLatexRubberPbr(): PbrTextureSet {
  const [ac, actx] = makeCanvas(256, 256);
  const [bc, bctx] = makeCanvas(256, 256);
  const [rc, rctx] = makeCanvas(256, 256);

  actx.fillStyle = '#f5c71a';
  actx.fillRect(0, 0, 256, 256);
  bctx.fillStyle = '#787878';
  bctx.fillRect(0, 0, 256, 256);
  rctx.fillStyle = '#525252';
  rctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 650; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const r = 1.2 + Math.random() * 2.2;
    actx.fillStyle = i % 2 === 0 ? 'rgba(255, 224, 90, 0.30)' : 'rgba(180, 128, 8, 0.22)';
    actx.beginPath();
    actx.arc(x, y, r, 0, Math.PI * 2);
    actx.fill();

    bctx.fillStyle = i % 2 === 0 ? '#a4a4a4' : '#585858';
    bctx.beginPath();
    bctx.arc(x, y, r, 0, Math.PI * 2);
    bctx.fill();
  }

  const br = canvasesToRgDataTexture(bc, bctx, rc, rctx, 2, 2);
  return {
    map: canvasToDataTexture(ac, actx, true, 2, 2),
    bumpMap: br,
    roughnessMap: br,
  };
}

/** Cast-iron pineapple grenade texture with stenciled "SURPLUS '74 — PROBABLY FINE". */
export function createDudGrenadePbr(): PbrTextureSet {
  const [ac, actx] = makeCanvas(512, 256);
  const [bc, bctx] = makeCanvas(512, 256);

  actx.fillStyle = '#3f4b30';
  actx.fillRect(0, 0, 512, 256);
  bctx.fillStyle = '#404040';
  bctx.fillRect(0, 0, 512, 256);

  // Waffle cast-iron pineapple blocks
  for (let y = 12; y < 244; y += 32) {
    for (let x = 8; x < 504; x += 32) {
      actx.fillStyle = '#4a5739';
      actx.fillRect(x, y, 24, 24);
      actx.strokeStyle = '#242b1c';
      actx.lineWidth = 3;
      actx.strokeRect(x, y, 24, 24);

      bctx.fillStyle = '#d4d4d4';
      bctx.fillRect(x + 2, y + 2, 20, 20);
    }
  }

  // Painted yellow surplus belly stripe + stenciled text!
  actx.fillStyle = 'rgba(222, 178, 32, 0.90)';
  actx.fillRect(0, 102, 512, 52);
  actx.fillStyle = '#1c1d16';
  actx.font = '900 22px "Courier New", monospace';
  actx.textAlign = 'center';
  actx.fillText("SURPLUS '74 — PROBABLY FINE", 256, 136);

  return {
    map: canvasToDataTexture(ac, actx, true, 1, 1),
    bumpMap: canvasToRedDataTexture(bc, bctx, 1, 1),
  };
}

/** Crinkled woven-cloth "BANG!" novelty pennant with creases & stitch border. */
export function createWovenBangFlagPbr(): PbrTextureSet {
  const [ac, actx] = makeCanvas(512, 320);
  const [bc, bctx] = makeCanvas(512, 320);

  actx.fillStyle = '#be1c24';
  actx.fillRect(0, 0, 512, 320);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, 512, 320);

  // Woven linen fabric cross-hatch
  for (let i = 0; i < 512; i += 4) {
    actx.fillStyle = 'rgba(255,235,210,0.06)';
    actx.fillRect(i, 0, 1, 320);
    bctx.fillStyle = '#929292';
    bctx.fillRect(i, 0, 1, 320);
  }
  for (let j = 0; j < 320; j += 4) {
    actx.fillStyle = 'rgba(40,0,0,0.08)';
    actx.fillRect(0, j, 512, 1);
    bctx.fillStyle = '#6c6c6c';
    bctx.fillRect(0, j, 512, 1);
  }

  // Diagonal cloth creases
  for (let k = 0; k < 7; k++) {
    const x0 = 40 + k * 70;
    const g = actx.createLinearGradient(x0, 0, x0 + 45, 320);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.5, 'rgba(0,0,0,0.18)');
    g.addColorStop(1, 'rgba(255,255,255,0.08)');
    actx.fillStyle = g;
    actx.fillRect(x0, 0, 48, 320);

    bctx.fillStyle = k % 2 === 0 ? 'rgba(220,220,220,0.3)' : 'rgba(40,40,40,0.3)';
    bctx.fillRect(x0, 0, 32, 320);
  }

  // Stitched off-white frame
  actx.strokeStyle = '#f5e7c4';
  actx.lineWidth = 10;
  actx.setLineDash([18, 8]);
  actx.strokeRect(20, 20, 472, 280);
  actx.setLineDash([]);

  // Vintage block BANG! with drop shadow
  actx.font = '900 132px "Courier New", monospace';
  actx.textAlign = 'center';
  actx.textBaseline = 'middle';
  actx.fillStyle = 'rgba(45, 5, 8, 0.55)';
  actx.fillText('BANG!', 262, 174);
  actx.fillStyle = '#fff3d4';
  actx.fillText('BANG!', 256, 168);

  return {
    map: canvasToDataTexture(ac, actx, true, 1, 1),
    bumpMap: canvasToRedDataTexture(bc, bctx, 1, 1),
  };
}

/** Weathered industrial painted-steel faceplate for the 60A Exit Shutter Breaker Panel! */
export function createBreakerPanelPbr(): PbrTextureSet {
  const [ac, actx] = makeCanvas(512, 640);
  const [bc, bctx] = makeCanvas(512, 640);
  const [rc, rctx] = makeCanvas(512, 640);

  // Hammered industrial battleship-grey steel enamel
  const bg = actx.createLinearGradient(0, 0, 0, 640);
  bg.addColorStop(0, '#3c4347');
  bg.addColorStop(0.5, '#31373b');
  bg.addColorStop(1, '#252a2e');
  actx.fillStyle = bg;
  actx.fillRect(0, 0, 512, 640);

  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, 512, 640);
  rctx.fillStyle = '#787878';
  rctx.fillRect(0, 0, 512, 640);

  // Subtle grime, oil drips & hammered speckles
  for (let i = 0; i < 600; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 640;
    const s = 1 + Math.random() * 4;
    actx.fillStyle = i % 3 === 0 ? 'rgba(105,64,34,0.16)' : 'rgba(15,18,20,0.22)';
    actx.fillRect(x, y, s, s * 2);
    bctx.fillStyle = i % 2 === 0 ? '#949494' : '#686868';
    bctx.fillRect(x, y, s, s);
  }

  // Heavy recessed border bezel
  actx.strokeStyle = '#181c1f';
  actx.lineWidth = 14;
  actx.strokeRect(14, 14, 484, 612);
  actx.strokeStyle = '#5a6368';
  actx.lineWidth = 3;
  actx.strokeRect(24, 24, 464, 592);

  // 4 corner bolts / rivets
  for (const [rx, ry] of [[42, 42], [470, 42], [42, 598], [470, 598]]) {
    actx.fillStyle = '#5f686d';
    actx.beginPath();
    actx.arc(rx, ry, 11, 0, Math.PI * 2);
    actx.fill();
    actx.strokeStyle = '#181b1e';
    actx.lineWidth = 3;
    actx.stroke();
    bctx.fillStyle = '#e8e8e8';
    bctx.beginPath();
    bctx.arc(rx, ry, 11, 0, Math.PI * 2);
    bctx.fill();
  }

  // Top Header Stencil Plate: "EXIT SHUTTER BREAKER — 60A"
  actx.fillStyle = '#191d20';
  actx.fillRect(46, 38, 420, 62);
  actx.strokeStyle = '#9aa39a';
  actx.lineWidth = 2;
  actx.strokeRect(46, 38, 420, 62);
  actx.fillStyle = '#efe5c8';
  actx.font = '900 22px "Courier New", monospace';
  actx.textAlign = 'center';
  actx.fillText('EXIT SHUTTER BREAKER — 60A', 256, 66);
  actx.fillStyle = '#d69c24';
  actx.font = '700 14px "Courier New", monospace';
  actx.fillText('HIGH VOLTAGE • CERAMIC FUSE CARTRIDGES ONLY', 256, 89);

  // Fuse bay numbers 1..5
  actx.fillStyle = '#cfd6d2';
  actx.font = '900 18px "Courier New", monospace';
  for (let i = 0; i < 5; i++) {
    const cx = 92 + i * 82;
    actx.fillText(`0${i + 1}`, cx, 428);
  }

  // Bottom yellow-and-black diagonal hazard warning bar!
  const hy = 528;
  const hh = 56;
  actx.fillStyle = '#dba016';
  actx.fillRect(36, hy, 440, hh);
  actx.save();
  actx.beginPath();
  actx.rect(36, hy, 440, hh);
  actx.clip();
  actx.fillStyle = '#141517';
  for (let x = -40; x < 540; x += 40) {
    actx.beginPath();
    actx.moveTo(x, hy);
    actx.lineTo(x + 20, hy);
    actx.lineTo(x - 8, hy + hh);
    actx.lineTo(x - 28, hy + hh);
    actx.closePath();
    actx.fill();
  }
  actx.restore();
  actx.fillStyle = '#141517';
  actx.fillRect(148, hy + 12, 216, 32);
  actx.fillStyle = '#f5ca3c';
  actx.font = '900 16px "Courier New", monospace';
  actx.fillText('CAUTION: 240V SHUTTER', 256, hy + 34);

  const br = canvasesToRgDataTexture(bc, bctx, rc, rctx, 1, 1);
  return {
    map: canvasToDataTexture(ac, actx, true, 1, 1),
    bumpMap: br,
    roughnessMap: br,
  };
}

/** Chiaroscuro antique Victorian Archivist oil portrait for the Grand Reading Hall hero wall! */
export function createArchivePortraitTexture(): THREE.DataTexture {
  const [c, ctx] = makeCanvas(512, 640);

  // Deep Rembrandt chiaroscuro olive-indigo oil backdrop
  const bg = ctx.createRadialGradient(256, 225, 30, 256, 310, 360);
  bg.addColorStop(0, '#443a2c');
  bg.addColorStop(0.45, '#221d18');
  bg.addColorStop(1, '#0c0b0d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 640);

  // Subtle vertical antique library shelves painted in shadowed background
  ctx.fillStyle = 'rgba(18, 13, 10, 0.55)';
  ctx.fillRect(28, 60, 110, 520);
  ctx.fillRect(374, 60, 110, 520);

  // Dark Victorian greatcoat silhouette
  ctx.fillStyle = '#141214';
  ctx.beginPath();
  ctx.moveTo(76, 640);
  ctx.quadraticCurveTo(120, 410, 210, 375);
  ctx.lineTo(302, 375);
  ctx.quadraticCurveTo(392, 410, 436, 640);
  ctx.closePath();
  ctx.fill();

  // Crisp ivory high Victorian collar & crimson cravat
  ctx.fillStyle = '#c8b896';
  ctx.beginPath();
  ctx.moveTo(222, 360);
  ctx.lineTo(256, 428);
  ctx.lineTo(290, 360);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#6e1b1f';
  ctx.fillRect(246, 386, 20, 68);

  // Gaunt stern Archivist head (oil-painted chiaroscuro!)
  const faceG = ctx.createRadialGradient(236, 245, 16, 256, 260, 92);
  faceG.addColorStop(0, '#c8b190');
  faceG.addColorStop(0.65, '#8a7254');
  faceG.addColorStop(1, '#3b2e21');
  ctx.fillStyle = faceG;
  ctx.beginPath();
  ctx.ellipse(256, 255, 68, 92, 0, 0, Math.PI * 2);
  ctx.fill();

  // Swept silver-grey hair & stern brows
  ctx.fillStyle = '#5e5850';
  ctx.beginPath();
  ctx.ellipse(256, 185, 74, 40, 0, Math.PI, Math.PI * 2);
  ctx.fill();

  // Deep shadowy eye sockets + tiny eerie glinting spectacles!
  ctx.fillStyle = '#1c1512';
  ctx.beginPath();
  ctx.ellipse(230, 252, 16, 10, 0, 0, Math.PI * 2);
  ctx.ellipse(282, 252, 16, 10, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#c9a354';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(230, 252, 19, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(282, 252, 19, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(249, 252);
  ctx.lineTo(263, 252);
  ctx.stroke();

  // Tiny eerie specular glints in painted eyes
  ctx.fillStyle = '#efe5c6';
  ctx.beginPath();
  ctx.arc(234, 249, 3, 0, Math.PI * 2);
  ctx.arc(286, 249, 3, 0, Math.PI * 2);
  ctx.fill();

  // Stern silver mustache & nose bridge shadow
  ctx.strokeStyle = '#473626';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(256, 248);
  ctx.lineTo(252, 290);
  ctx.lineTo(264, 292);
  ctx.stroke();

  ctx.fillStyle = '#6e665c';
  ctx.beginPath();
  ctx.ellipse(256, 308, 34, 9, 0, 0, Math.PI * 2);
  ctx.fill();

  // Fine aged oil craquelure varnish lines
  ctx.strokeStyle = 'rgba(20, 14, 10, 0.22)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 90; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 640;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (Math.random() - 0.5) * 40, y + (Math.random() - 0.5) * 40);
    ctx.stroke();
  }

  return canvasToDataTexture(c, ctx, true, 1, 1);
}

/** Dark library damask wallpaper + antique plaque textures. */
export function createLibraryDamaskPbr(): PbrTextureSet {
  const [ac, actx] = makeCanvas(512, 512);
  const [bc, bctx] = makeCanvas(512, 512);

  actx.fillStyle = '#1b2220';
  actx.fillRect(0, 0, 512, 512);
  bctx.fillStyle = '#707070';
  bctx.fillRect(0, 0, 512, 512);

  // Subtle vertical heritage wallpaper stripes + gilded diamond medallions
  for (let x = 0; x < 512; x += 64) {
    actx.fillStyle = 'rgba(42, 52, 46, 0.45)';
    actx.fillRect(x, 0, 28, 512);
    for (let y = 32; y < 512; y += 96) {
      actx.strokeStyle = 'rgba(130, 108, 66, 0.28)';
      actx.lineWidth = 2;
      actx.beginPath();
      actx.moveTo(x + 32, y - 20);
      actx.lineTo(x + 48, y);
      actx.lineTo(x + 32, y + 20);
      actx.lineTo(x + 16, y);
      actx.closePath();
      actx.stroke();

      bctx.strokeStyle = '#9c9c9c';
      bctx.stroke();
    }
  }

  return {
    map: canvasToDataTexture(ac, actx, true, 3, 2),
    bumpMap: canvasToRedDataTexture(bc, bctx, 3, 2),
  };
}

/** Engraved antique brass plaque (used beneath hero portrait & on bookstack endcaps!). */
export function createBrassPlaqueTexture(line1: string, line2: string): THREE.DataTexture {
  const [c, ctx] = makeCanvas(512, 128);
  const g = ctx.createLinearGradient(0, 0, 512, 128);
  g.addColorStop(0, '#96712e');
  g.addColorStop(0.5, '#cfa652');
  g.addColorStop(1, '#7d5a20');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 128);

  ctx.strokeStyle = '#3b280b';
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 496, 112);

  ctx.fillStyle = '#241706';
  ctx.textAlign = 'center';
  ctx.font = '900 28px "Courier New", monospace';
  ctx.fillText(line1, 256, 56);
  ctx.font = '700 18px "Courier New", monospace';
  ctx.fillText(line2, 256, 94);

  return canvasToDataTexture(c, ctx, true, 1, 1);
}

/** Printed "HELLO MY NAME IS: GARY" contractor sticker badge! */
export function createGaryNameTagTexture(): THREE.DataTexture {
  const [c, ctx] = makeCanvas(256, 160);
  ctx.fillStyle = '#f2eee2';
  ctx.fillRect(0, 0, 256, 160);
  ctx.fillStyle = '#b81d1d';
  ctx.fillRect(0, 0, 256, 54);

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.font = '900 22px "Courier New", monospace';
  ctx.fillText('HELLO', 128, 25);
  ctx.font = '700 14px "Courier New", monospace';
  ctx.fillText('MY NAME IS', 128, 45);

  // Shaky black marker "GARY"
  ctx.fillStyle = '#18181c';
  ctx.font = 'italic 900 56px "Courier New", monospace';
  ctx.fillText(REMIX.gary.shortName, 128, 122);

  return canvasToDataTexture(c, ctx, true, 1, 1);
}
