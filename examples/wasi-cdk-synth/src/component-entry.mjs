export async function synthesize() {
  const { synthesize: synthesizeStack } = await import('./synth.mjs');
  return JSON.stringify(await synthesizeStack());
}
