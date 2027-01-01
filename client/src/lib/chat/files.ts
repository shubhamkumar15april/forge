/** Sending a chat file: ask the API for a link, then put the bytes straight into R2. */
export interface ChatUpload { ref: string; kind: "picture" | "video" | "file"; contentType: string; uploadUrl: string }

export const CHAT_FILE_TYPES = ["image/webp", "image/jpeg", "image/png", "video/mp4", "video/webm", "application/pdf"];

/** XMLHttpRequest because fetch cannot say how much of a large video has gone. */
export function putFile(url: string, contentType: string, file: Blob, onProgress?: (done: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    const failed = () => reject(new Error("The file could not be sent. Check your connection and try again."));
    request.open("PUT", url);
    request.setRequestHeader("Content-Type", contentType);
    request.upload.onprogress = (event) => { if (event.lengthComputable) onProgress?.(event.loaded / event.total); };
    request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : failed());
    request.onerror = failed;
    request.send(file);
  });
}

/** Text split into plain pieces and web addresses, so only real links become links. */
export function textParts(text: string): { text: string; href: string | null }[] {
  return text.split(/((?:https?:\/\/|www\.)[^\s<>]+[^\s<>.,:;!?'")\]])/gi).filter(Boolean)
    .map((part) => ({ text: part, href: /^https?:\/\//i.test(part) ? part : /^www\./i.test(part) ? `https://${part}` : null }));
}
