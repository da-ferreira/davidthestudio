// Fala em texto com o Whisper, para a VPS (Linux). Mesmo protocolo do voz.swift do Mac: fica de pé com o
// modelo na memória; cada pedido na entrada é [tamanho][vocabulário UTF-8][tamanho][áudio Int16 16 kHz mono]
// e cada resposta é uma linha de JSON.
#include <cstdint>
#include <cstdio>
#include <string>
#include <thread>
#include <vector>
#include "whisper.h"

static bool ler(void *dst, size_t n) { return fread(dst, 1, n, stdin) == n; }

static bool bloco(std::string &out) {
  uint32_t n;
  if (!ler(&n, 4)) return false;
  out.resize(n);
  return n == 0 || ler(out.data(), n);
}

static void responder(const char *chave, const std::string &valor) {
  std::string j = "{\"";
  j += chave;
  j += "\":\"";
  for (unsigned char c : valor) {
    if (c == '"' || c == '\\') j += '\\', j += c;
    else if (c == '\n') j += "\\n";
    else if (c < 0x20) j += ' ';
    else j += c;
  }
  j += "\"}\n";
  fwrite(j.data(), 1, j.size(), stdout);
  fflush(stdout);
}

int main(int argc, char **argv) {
  if (argc < 3) {
    fprintf(stderr, "uso: voz <modelo> <silero>\n");
    return 1;
  }
  whisper_log_set([](ggml_log_level, const char *, void *) {}, nullptr);
  auto cp = whisper_context_default_params();
  whisper_context *ctx = whisper_init_from_file_with_params(argv[1], cp);
  if (!ctx) {
    responder("erro", "O modelo de voz não abriu");
    return 1;
  }
  // Sem fala o Whisper inventa frases ("Legendas por…"): quem diz se há fala é o Silero.
  whisper_vad_context *vad = whisper_vad_init_from_file_with_params(argv[2], whisper_vad_default_context_params());
  // Sem placa de vídeo, a busca com 5 caminhos fica lenta demais; WHISPER_BEAM ajusta se a máquina aguentar.
  const char *beam = getenv("WHISPER_BEAM");
  const int caminhos = beam ? atoi(beam) : 1;

  std::string vocabulario, bruto;
  while (bloco(vocabulario) && bloco(bruto)) {
    std::vector<float> s(bruto.size() / 2);
    for (size_t i = 0; i < s.size(); i++) s[i] = int16_t(uint8_t(bruto[2 * i]) | uint8_t(bruto[2 * i + 1]) << 8) / 32768.0f;
    if (vad && whisper_vad_detect_speech(vad, s.data(), int(s.size()))) {
      bool fala = false;
      const float *p = whisper_vad_probs(vad);
      for (int i = 0, n = whisper_vad_n_probs(vad); i < n && !fala; i++) fala = p[i] > 0.5f;
      if (!fala) {
        responder("texto", "");
        continue;
      }
    }
    const bool longo = s.size() > 28 * 16000;
    // Áudio com menos de 1 s é recusado.
    if (s.size() < 17600) s.resize(17600, 0.0f);
    auto p = whisper_full_default_params(caminhos > 1 ? WHISPER_SAMPLING_BEAM_SEARCH : WHISPER_SAMPLING_GREEDY);
    p.beam_search.beam_size = caminhos;
    p.n_threads = int(std::thread::hardware_concurrency());
    p.print_progress = false;
    p.print_realtime = false;
    p.print_timestamps = false;
    // Sem os tempos é mais rápido, mas acima de 30 s ele cortaria palavras na emenda.
    p.no_timestamps = !longo;
    p.no_context = true;
    p.carry_initial_prompt = true;
    p.suppress_nst = true;
    p.language = "pt";
    p.initial_prompt = vocabulario.c_str();
    if (whisper_full(ctx, p, s.data(), int(s.size())) != 0) {
      responder("erro", "Não deu para entender o áudio");
      continue;
    }
    std::string texto;
    for (int i = 0; i < whisper_full_n_segments(ctx); i++) texto += whisper_full_get_segment_text(ctx, i);
    size_t a = texto.find_first_not_of(" \n\t"), b = texto.find_last_not_of(" \n\t");
    responder("texto", a == std::string::npos ? "" : texto.substr(a, b - a + 1));
  }
  return 0;
}
