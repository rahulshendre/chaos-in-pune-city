/** Upload only the first `count` items of an instanced attribute; the rest of the buffer is spare capacity. */
export function uploadFirst(attribute, count) {
  if (!attribute || !count) return;
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, count * attribute.itemSize);
  attribute.needsUpdate = true;
}
