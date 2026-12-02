/** Encode the selected AudioBuffer interval as mono PCM WAV for minimal upload. */
export function selectedSegmentWav(buffer: AudioBuffer, startSeconds: number, endSeconds: number, sourceName: string): File {
  const duration = buffer.duration;
  if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds)) throw new Error("ช่วงเสียงไม่ถูกต้อง");
  if (startSeconds < 0 || endSeconds <= startSeconds || endSeconds > duration + 0.01) {
    throw new Error("เสียงที่โหลดมาไม่ครอบคลุมช่วงที่เลือก กรุณาเปิดไฟล์ต้นฉบับเต็มแล้วเลือกช่วงใหม่");
  }
  const start = Math.max(0, Math.min(duration, startSeconds));
  const end = Math.max(0, Math.min(duration, endSeconds));
  const first = Math.floor(start * buffer.sampleRate);
  const last = Math.ceil(end * buffer.sampleRate);
  const frameCount = last - first;
  if (frameCount <= 0) throw new Error("ไม่พบเสียงในช่วงที่เลือก");

  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const bytesPerSample = 2;
  const dataBytes = frameCount * bytesPerSample;
  const wav = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(wav);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let frame = first; frame < last; frame++) {
    let sample = 0;
    for (const channel of channels) sample += channel[frame] ?? 0;
    sample /= channels.length;
    const pcm = Math.round(Math.max(-1, Math.min(1, sample)) * (sample < 0 ? 32768 : 32767));
    view.setInt16(offset, pcm, true);
    offset += bytesPerSample;
  }

  const stem = sourceName.replace(/\.[^.]*$/, "") || "melodify";
  const clipName = `${stem}.segment.wav`;
  return new File([wav], clipName, { type: "audio/wav", lastModified: Date.now() });
}
