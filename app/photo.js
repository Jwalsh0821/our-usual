// Re-encode the visible pixels before upload so original names, locations, and
// camera metadata never leave the phone with the photo.
export async function preparePhoto(file) {
  if (!file || file.type === 'image/svg+xml' || (file.type && !file.type.startsWith('image/'))) {
    throw Error('Choose a photo from your library.');
  }
  const source = URL.createObjectURL(file);
  const image = new Image();
  const canvas = document.createElement('canvas');
  try {
    image.src = source;
    try {
      await image.decode();
    } catch {
      throw Error('This photo couldn’t be opened. Try a JPEG or a screenshot.');
    }
    const scale = Math.min(1, 1200 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw Error('This phone couldn’t prepare the photo. Try again.');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    if (!jpeg || jpeg.type !== 'image/jpeg' || jpeg.size > 2 * 1024 * 1024) {
      throw Error('This photo couldn’t be saved. Try a smaller picture.');
    }
    return jpeg;
  } finally {
    URL.revokeObjectURL(source);
    canvas.width = canvas.height = 0;
  }
}
