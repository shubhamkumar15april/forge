/** Draws a photo or a video frame no longer than `edge` and saves it. */
export async function draw(image: CanvasImageSource & { width: number; height: number }, edge: number, quality: number, type: string): Promise<Blob> {
  const scale = Math.min(1, edge / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Photos cannot be prepared in this browser.");
  if (type === "image/jpeg") {
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  // Give the memory back at once; iPhones allow very little for canvases.
  canvas.width = canvas.height = 0;
  if (!blob) throw new Error("This photo is too big for this browser.");
  return blob;
}
