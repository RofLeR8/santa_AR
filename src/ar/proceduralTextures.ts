import * as THREE from 'three';

/** Soft radial glow used by the reticle and contact shadows. */
export function createRadialTexture(
  stops: Array<[number, string]>,
  size = 256,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const gradient = ctx.createRadialGradient(
      size / 2,
      size / 2,
      0,
      size / 2,
      size / 2,
      size / 2,
    );
    for (const [offset, color] of stops) gradient.addColorStop(offset, color);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function createSoftShadowTexture(): THREE.CanvasTexture {
  return createRadialTexture(
    [
      [0, 'rgba(0,0,0,0.95)'],
      [0.38, 'rgba(0,0,0,0.62)'],
      [0.7, 'rgba(0,0,0,0.2)'],
      [1, 'rgba(0,0,0,0)'],
    ],
    256,
  );
}

/** Hand-drawn "!" icon for the moment Santa notices the viewer. */
export function createExclamationTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    ctx.translate(size / 2, size / 2);
    ctx.rotate(-0.13);

    const barGradient = ctx.createLinearGradient(-30, -96, 30, 96);
    barGradient.addColorStop(0, '#fff8dc');
    barGradient.addColorStop(0.45, '#ffd77a');
    barGradient.addColorStop(1, '#f2a63a');

    // Outer glow
    ctx.shadowColor = 'rgba(255, 174, 66, 0.95)';
    ctx.shadowBlur = 32;

    // Exclamation bar
    ctx.beginPath();
    ctx.moveTo(-23, -98);
    ctx.quadraticCurveTo(0, -112, 23, -98);
    ctx.lineTo(13, 37);
    ctx.quadraticCurveTo(0, 48, -13, 37);
    ctx.closePath();
    ctx.fillStyle = barGradient;
    ctx.fill();
    ctx.lineWidth = 7;
    ctx.strokeStyle = '#8e1424';
    ctx.stroke();

    // Dot
    ctx.beginPath();
    ctx.arc(0, 82, 22, 0, Math.PI * 2);
    ctx.fillStyle = barGradient;
    ctx.fill();
    ctx.stroke();

    // Highlights
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.moveTo(-11, -88);
    ctx.lineTo(-3, -86);
    ctx.lineTo(-8, 26);
    ctx.lineTo(-14, 26);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(-8, 77, 5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Paper gift tag with a short greeting. */
export function createGiftTagTexture(lineOne: string, lineTwo: string): THREE.CanvasTexture {
  const width = 512;
  const height = 352;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#f6ead2';
    ctx.fillRect(0, 0, width, height);

    // Subtle paper grain
    for (let i = 0; i < 1400; i++) {
      ctx.fillStyle = `rgba(120, 86, 44, ${Math.random() * 0.045})`;
      ctx.fillRect(Math.random() * width, Math.random() * height, 2, 2);
    }

    ctx.strokeStyle = '#b22336';
    ctx.lineWidth = 10;
    ctx.strokeRect(18, 18, width - 36, height - 36);
    ctx.strokeStyle = 'rgba(190, 151, 78, 0.85)';
    ctx.lineWidth = 3;
    ctx.strokeRect(34, 34, width - 68, height - 68);

    ctx.fillStyle = '#8f1729';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'italic 600 118px "Cormorant Garamond", Georgia, serif';
    ctx.fillText(lineOne, width / 2, 138);
    ctx.font = 'italic 500 64px "Cormorant Garamond", Georgia, serif';
    ctx.fillStyle = '#6d4a25';
    ctx.fillText(lineTwo, width / 2, 246);

    // Little snowflake ornament
    ctx.save();
    ctx.translate(width / 2, 52);
    ctx.strokeStyle = '#b22336';
    ctx.lineWidth = 4;
    for (let i = 0; i < 6; i++) {
      ctx.rotate(Math.PI / 3);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, 22);
      ctx.moveTo(-6, 11);
      ctx.lineTo(0, 16);
      ctx.lineTo(6, 11);
      ctx.stroke();
    }
    ctx.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
