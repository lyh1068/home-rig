// upright.js - run by macOS's own osascript: makes an upright PNG copy of a picture, without place, date or camera details.
// Arguments: the picture, the copy to write, the longest side in pixels. Phone photos are often stored lying on their side.
ObjC.import('ImageIO');
function run([from, to, side]) {
  const url = p => $.NSURL.fileURLWithPath(p), source = $.CGImageSourceCreateWithURL(url(from), $());
  const picture = $.CGImageSourceCreateThumbnailAtIndex(source, 0, $({ kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: Number(side) }));
  const copy = $.CGImageDestinationCreateWithURL(url(to), $('public.png'), 1, $());
  $.CGImageDestinationAddImage(copy, picture, $());
  if (!$.CGImageDestinationFinalize(copy)) throw new Error('not a picture');
}
