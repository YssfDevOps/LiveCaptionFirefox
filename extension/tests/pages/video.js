// Vídeo sintético: un lienzo animado convertido en stream, sin archivos ni red.
const canvas = document.createElement('canvas');
canvas.width = 640;
canvas.height = 360;
const g = canvas.getContext('2d');
let hue = 0;
setInterval(() => {
  hue = (hue + 3) % 360;
  g.fillStyle = `hsl(${hue} 45% 45%)`;
  g.fillRect(0, 0, 640, 360);
}, 40);
const video = document.querySelector('video');
video.srcObject = canvas.captureStream(25);
video.muted = true;
video.play();
