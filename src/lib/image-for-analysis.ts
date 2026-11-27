const SUPPORTED = new Set(["image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp"]);

/** Convert any browser-decodable image to a JPEG data URL OpenAI accepts. */
export async function fileToJpegDataUrl(file: File): Promise<string> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(
      "This image format isn’t supported. Please use PNG, JPEG, GIF, or WebP (iPhone: set Camera to Most Compatible).",
    );
  }

  const maxEdge = 2048;
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    throw new Error("Could not process this image. Try another photo.");
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
  if (!dataUrl.startsWith("data:image/jpeg")) {
    throw new Error("Could not convert this image to JPEG. Try a different photo.");
  }
  return dataUrl;
}

export function isLikelySupportedImage(file: File): boolean {
  if (file.type && SUPPORTED.has(file.type.toLowerCase())) return true;
  // Some mobile browsers omit type; extension is a weak hint only.
  const name = file.name.toLowerCase();
  return /\.(png|jpe?g|gif|webp)$/.test(name) || !file.type;
}

export function jpegBase64FromDataUrl(dataUrl: string): string {
  const comma = dataUrl.indexOf(",");
  return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
}
