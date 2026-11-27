const HEIC_TYPES = new Set(["image/heic", "image/heif", "image/heic-sequence", "image/heif-sequence"]);

function looksLikeHeic(file: File): boolean {
  const type = (file.type || "").toLowerCase();
  if (HEIC_TYPES.has(type)) return true;
  return /\.hei[cf]$/i.test(file.name);
}

async function heicToJpegBlob(file: Blob): Promise<Blob> {
  const heic2any = (await import("heic2any")).default;
  const converted = await heic2any({
    blob: file,
    toType: "image/jpeg",
    quality: 0.92,
  });
  const blob = Array.isArray(converted) ? converted[0] : converted;
  if (!(blob instanceof Blob)) {
    throw new Error("Could not convert HEIC photo. Try exporting it as JPEG.");
  }
  return blob;
}

async function blobToJpegDataUrl(source: Blob): Promise<string> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(source);
  } catch {
    throw new Error("Could not read this image. Try another photo or export it as JPEG/PNG.");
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

/** Convert any common photo (including HEIC/HEIF) to a JPEG data URL OpenAI accepts. */
export async function fileToJpegDataUrl(file: File): Promise<string> {
  if (file.type && !file.type.startsWith("image/") && !looksLikeHeic(file)) {
    throw new Error("Please upload an image file.");
  }

  const tryNative = () => blobToJpegDataUrl(file);
  const tryHeic = async () => blobToJpegDataUrl(await heicToJpegBlob(file));

  if (looksLikeHeic(file)) {
    try {
      return await tryHeic();
    } catch {
      // Safari can often decode HEIC natively.
      return await tryNative();
    }
  }

  try {
    return await tryNative();
  } catch (nativeErr) {
    // Mislabelled HEIC (empty type / wrong mime) — attempt converter once.
    try {
      return await tryHeic();
    } catch {
      throw nativeErr;
    }
  }
}

/** Accept any image picker result; conversion handles HEIC and other formats. */
export function isLikelySupportedImage(file: File): boolean {
  if (!file.type || file.type.startsWith("image/")) return true;
  return /\.(png|jpe?g|gif|webp|hei[cf]|avif|bmp|tiff?)$/i.test(file.name);
}

export function jpegBase64FromDataUrl(dataUrl: string): string {
  const comma = dataUrl.indexOf(",");
  return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
}
