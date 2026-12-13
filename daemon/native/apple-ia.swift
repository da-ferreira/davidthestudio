// Modelo da Apple no próprio Mac (Foundation Models). Modos:
//   status            → {"motivo": null | "desligada" | "sem-suporte" | "baixando" | "indisponivel"}
//   triagem (padrão)  → lê o e-mail na entrada e devolve {"categoria","resumo"}
//   texto             → lê {"instrucoes","prompt"} na entrada e devolve o texto gerado
import Foundation
import FoundationModels

func falha(_ msg: String, _ code: Int32) -> Never {
  FileHandle.standardError.write("\(msg)\n".data(using: .utf8)!)
  exit(code)
}

func json(_ obj: Any) {
  print(String(decoding: try! JSONSerialization.data(withJSONObject: obj), as: UTF8.self))
}

let args = CommandLine.arguments
let modo = args.contains("--status") || args.contains("status") ? "status" : args.contains("texto") ? "texto" : "triagem"

if modo == "status" {
  var motivo: String? = nil
  if case .unavailable(let r) = SystemLanguageModel.default.availability {
    switch r {
    case .appleIntelligenceNotEnabled: motivo = "desligada"
    case .deviceNotEligible: motivo = "sem-suporte"
    case .modelNotReady: motivo = "baixando"
    @unknown default: motivo = "indisponivel"
    }
  }
  json(["motivo": motivo.map { $0 as Any } ?? NSNull()])
  exit(0)
}

guard case .available = SystemLanguageModel.default.availability else { falha("modelo da Apple indisponível: \(SystemLanguageModel.default.availability)", 2) }
let entrada = String(decoding: FileHandle.standardInput.readDataToEndOfFile(), as: UTF8.self)

do {
  if modo == "texto" {
    guard let pedido = try JSONSerialization.jsonObject(with: Data(entrada.utf8)) as? [String: String], let prompt = pedido["prompt"] else { falha("entrada inválida", 1) }
    let session = LanguageModelSession(instructions: pedido["instrucoes"] ?? "")
    print(try await session.respond(to: prompt).content)
  } else {
    // Esquema montado em código: as macros @Generable só vêm com o Xcode, não com as Command Line Tools.
    let categoria = DynamicGenerationSchema(name: "Categoria", anyOf: ["importante", "convite", "newsletter", "outro"])
    let triagem = DynamicGenerationSchema(name: "Triagem", properties: [
      .init(name: "categoria", description: "importante: alguém escrevendo diretamente, pedido, prazo, problema ou resposta esperada. convite: convite de reunião ou evento. newsletter: newsletter, promoção, marketing, aviso automático ou notificação de sistema. outro: o resto.", schema: categoria),
      .init(name: "resumo", description: "Uma frase curta em português do Brasil dizendo o que o e-mail quer, sem repetir o remetente.", schema: DynamicGenerationSchema(type: String.self)),
    ])
    let session = LanguageModelSession(instructions: "Você faz a triagem da caixa de entrada de um desenvolvedor brasileiro. Classifique o e-mail e resuma em uma frase.")
    let r = try await session.respond(to: entrada, schema: try GenerationSchema(root: triagem, dependencies: []))
    json(["categoria": try r.content.value(String.self, forProperty: "categoria"), "resumo": try r.content.value(String.self, forProperty: "resumo")])
  }
} catch {
  falha("\(error)", 1)
}
