// Fala em texto com o Whisper. Fica de pé com o modelo na memória; cada pedido na entrada é
// [tamanho][vocabulário UTF-8][tamanho][áudio Int16 16 kHz mono] e cada resposta é uma linha de JSON.
import Foundation
import whisper

let entrada = FileHandle.standardInput

func ler(_ n: Int) -> Data? {
  var d = Data()
  while d.count < n {
    guard let p = try? entrada.read(upToCount: n - d.count), !p.isEmpty else { return nil }
    d.append(p)
  }
  return d
}

func bloco() -> Data? {
  guard let t = ler(4) else { return nil }
  let n = t.withUnsafeBytes { Int($0.loadUnaligned(as: UInt32.self).littleEndian) }
  return n == 0 ? Data() : ler(n)
}

func responder(_ r: [String: String]) {
  FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: r) + Data("\n".utf8))
}

whisper_log_set({ _, _, _ in }, nil)
var cp = whisper_context_default_params()
cp.use_gpu = true
cp.flash_attn = true
guard let ctx = whisper_init_from_file_with_params(CommandLine.arguments[1], cp) else {
  responder(["erro": "O modelo de voz não abriu"])
  _exit(1)
}

// Sem fala o Whisper inventa frases ("Legendas por…"): quem diz se há fala é o Silero.
let vad = whisper_vad_init_from_file_with_params(
  URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent().appendingPathComponent("silero.bin").path, whisper_vad_default_context_params())
func temFala(_ s: [Float]) -> Bool {
  guard let vad, whisper_vad_detect_speech(vad, s, Int32(s.count)) else { return true }
  let trechos = UnsafeBufferPointer(start: whisper_vad_probs(vad), count: Int(whisper_vad_n_probs(vad)))
  return trechos.contains { $0 > 0.5 }
}

while let vocabulario = bloco(), let audio = bloco() {
  var s = audio.withUnsafeBytes { b in b.bindMemory(to: Int16.self).map { Float(Int16(littleEndian: $0)) / 32768 } }
  guard temFala(s) else {
    responder(["texto": ""])
    continue
  }
  let longo = s.count > 28 * 16000
  // Áudio com menos de 1 s é recusado.
  if s.count < 17600 { s += [Float](repeating: 0, count: 17600 - s.count) }
  var p = whisper_full_default_params(WHISPER_SAMPLING_BEAM_SEARCH)
  p.beam_search.beam_size = 5
  p.print_progress = false
  p.print_realtime = false
  p.print_timestamps = false
  // Sem os tempos é mais rápido, mas acima de 30 s ele cortaria palavras na emenda.
  p.no_timestamps = !longo
  p.no_context = true
  p.carry_initial_prompt = true
  p.suppress_nst = true
  let ok = "pt".withCString { pt in
    String(decoding: vocabulario, as: UTF8.self).withCString { v in
      p.language = pt
      p.initial_prompt = v
      return whisper_full(ctx, p, s, Int32(s.count)) == 0
    }
  }
  guard ok else {
    responder(["erro": "Não deu para entender o áudio"])
    continue
  }
  let texto = (0..<whisper_full_n_segments(ctx)).map { String(cString: whisper_full_get_segment_text(ctx, $0)) }.joined()
  responder(["texto": texto.trimmingCharacters(in: .whitespacesAndNewlines)])
}
// A saída normal quebra ao desmontar o Metal.
_exit(0)
