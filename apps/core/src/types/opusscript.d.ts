declare module "opusscript" {
  export default class OpusScript {
    static Application: { VOIP: number; AUDIO: number; RESTRICTED_LOWDELAY: number };
    constructor(sampleRate: number, channels: number, application: number);
    encode(pcm: Buffer, frameSize: number): Buffer;
    decode(opus: Buffer): Buffer;
    delete(): void;
  }
}
