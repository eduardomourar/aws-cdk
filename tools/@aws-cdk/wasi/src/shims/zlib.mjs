function unimplemented(name) {
  return () => {
    throw new Error(`zlib.${name} is not supported in this environment`);
  };
}

export const gzipSync = unimplemented('gzipSync');
export const gunzipSync = unimplemented('gunzipSync');
export const deflateSync = unimplemented('deflateSync');
export const inflateSync = unimplemented('inflateSync');

export default { gzipSync, gunzipSync, deflateSync, inflateSync };
