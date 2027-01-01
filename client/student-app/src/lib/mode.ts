let preview = false;
/** True inside the App designer page, where nothing is read from or kept on the device. */
export const isPreview = () => preview;
export const markPreview = () => { preview = true; };
