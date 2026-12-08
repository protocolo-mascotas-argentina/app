/**
 * QR reading: the built-in BarcodeDetector where it exists (Chrome on Android),
 * otherwise the zxing-wasm version, loaded only then and served from this app (works offline).
 */
interface Detector {
  detect(src: ImageBitmapSource | HTMLVideoElement): Promise<{ rawValue: string }[]>;
}

let detector: Promise<Detector> | null = null;

export function getDetector(): Promise<Detector> {
  detector ??= (async () => {
    const Native = (globalThis as any).BarcodeDetector;
    if (Native) {
      try {
        if ((await Native.getSupportedFormats()).includes('qr_code')) return new Native({ formats: ['qr_code'] });
      } catch {
        /* fall through */
      }
    }
    const [{ BarcodeDetector, prepareZXingModule }, { default: wasmUrl }] = await Promise.all([
      import('barcode-detector/ponyfill'),
      import('zxing-wasm/reader/zxing_reader.wasm?url'),
    ]);
    prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) } });
    return new BarcodeDetector({ formats: ['qr_code'] }) as unknown as Detector;
  })();
  return detector;
}

export async function openCamera(video: HTMLVideoElement): Promise<MediaStream> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  video.srcObject = stream;
  video.setAttribute('playsinline', '');
  video.muted = true;
  await video.play();
  return stream;
}

/** Keeps the screen on while showing or reading codes. */
export async function keepAwake(): Promise<() => void> {
  try {
    const lock = await (navigator as any).wakeLock?.request('screen');
    return () => lock?.release?.();
  } catch {
    return () => {};
  }
}
