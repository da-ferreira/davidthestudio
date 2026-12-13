// Triagem de e-mail com o modelo da Apple no próprio Mac. Lê o e-mail na entrada e devolve {"categoria","resumo"}.
import Foundation
import FoundationModels

func falha(_ msg: String, _ code: Int32) -> Never {
  FileHandle.standardError.write("\(msg)\n".data(using: .utf8)!)
  exit(code)
}

guard case .available = SystemLanguageModel.default.availability else { falha("modelo da Apple indisponível: \(SystemLanguageModel.default.availability)", 2) }

// Esquema montado em código: as macros @Generable só vêm com o Xcode, não com as Command Line Tools.
let categoria = DynamicGenerationSchema(name: "Categoria", anyOf: ["importante", "convite", "newsletter", "outro"])
let triagem = DynamicGenerationSchema(name: "Triagem", properties: [
  .init(name: "categoria", description: "importante: alguém escrevendo diretamente, pedido, prazo, problema ou resposta esperada. convite: convite de reunião ou evento. newsletter: newsletter, promoção, marketing, aviso automático ou notificação de sistema. outro: o resto.", schema: categoria),
  .init(name: "resumo", description: "Uma frase curta em português do Brasil dizendo o que o e-mail quer, sem repetir o remetente.", schema: DynamicGenerationSchema(type: String.self)),
])

let texto = String(decoding: FileHandle.standardInput.readDataToEndOfFile(), as: UTF8.self)
let session = LanguageModelSession(instructions: "Você faz a triagem da caixa de entrada de um desenvolvedor brasileiro. Classifique o e-mail e resuma em uma frase.")
do {
  let schema = try GenerationSchema(root: triagem, dependencies: [])
  let r = try await session.respond(to: texto, schema: schema)
  let out = ["categoria": try r.content.value(String.self, forProperty: "categoria"), "resumo": try r.content.value(String.self, forProperty: "resumo")]
  print(String(decoding: try JSONSerialization.data(withJSONObject: out), as: UTF8.self))
} catch {
  falha("\(error)", 1)
}
