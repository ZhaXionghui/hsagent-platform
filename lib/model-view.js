// Fields that carry authentication material or a login transcript. Tool results
// are the model-visible surface, so these keys are removed at every depth.
const hiddenKey = /^(?:output|password|passwd|otp|secret|token|redactions?|terminal|authTail|pendingEcho|input|privateKey|ciphertext|askpass)$/i;

export function modelView(value, depth = 0) {
  if (depth > 8 || value == null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(item => modelView(item, depth + 1));
  const clean = {};
  for (const [key, item] of Object.entries(value)) {
    if (hiddenKey.test(key)) continue;
    clean[key] = modelView(item, depth + 1);
  }
  return clean;
}
