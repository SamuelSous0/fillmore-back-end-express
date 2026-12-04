import models from "../models/index.js";
import { viagemService, alunoService, rotaService } from "../services/index.js";
import { AppError } from "../utils/index.js";

const DIAS_NOMES_PT = [
  "Domingo",
  "Segunda-feira",
  "Terça-feira",
  "Quarta-feira",
  "Quinta-feira",
  "Sexta-feira",
  "Sábado",
];

const DIAS_CURTOS_PT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

const formatarDataBR = (iso) => {
  const p = String(iso || "").slice(0, 10).split("-");
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : iso;
};

const validarAlunoTemTransporteNaData = async (
  aluno,
  dataISO,
  turnoAlvo = "AMBOS",
  sentidoAlvo = "AMBOS",
) => {
  const { vinculos, programacaoSemanal, diasComTransporte } =
    await rotaService.obterProgramacaoSemanalAluno(aluno);

  if (vinculos.length === 0) {
    throw new AppError(
      "Este aluno ainda não está vinculado a nenhuma rota escolar.",
      400,
    );
  }

  const diaSemana = rotaService.extrairDiaSemana(dataISO);
  const diaProg = programacaoSemanal[String(diaSemana)];
  const nomeDia = DIAS_NOMES_PT[diaSemana] || "este dia";
  const listaDias = diasComTransporte.map((d) => DIAS_CURTOS_PT[d]).join(", ");

  if (!diaProg || Object.keys(diaProg).length === 0) {
    throw new AppError(
      `${aluno.nome} não tem aula/transporte programado para ${nomeDia} (${formatarDataBR(dataISO)}). Dias com transporte: ${listaDias || "nenhum"}.`,
      400,
    );
  }

  const tUpper = String(turnoAlvo || "AMBOS").toUpperCase();
  const sUpper = String(sentidoAlvo || "AMBOS").toUpperCase();

  const turnosDoDia =
    tUpper === "MANHA" || tUpper === "TARDE"
      ? diaProg[tUpper]
        ? [tUpper]
        : []
      : Object.keys(diaProg);

  if (turnosDoDia.length === 0) {
    const labelTurno = tUpper === "MANHA" ? "Manhã" : "Tarde";
    throw new AppError(
      `${aluno.nome} não possui transporte no turno da ${labelTurno} nesta ${nomeDia} (${formatarDataBR(dataISO)}).`,
      400,
    );
  }

  if (sUpper === "IDA" || sUpper === "VOLTA") {
    const algumTurnoTemSentido = turnosDoDia.some((t) =>
      (diaProg[t] || []).includes(sUpper),
    );
    if (!algumTurnoTemSentido) {
      const outro = sUpper === "IDA" ? "Volta" : "Ida";
      throw new AppError(
        `Neste dia e turno, ${aluno.nome} só possui transporte na ${outro}.`,
        400,
      );
    }
  }

  return true;
};

const getHojeRecifeISO = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Recife",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

const validarDataHojeOuFutura = (dataISO) => {
  const limpa = String(dataISO || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(limpa)) {
    throw new AppError("Informe uma data válida (AAAA-MM-DD).", 400);
  }
  const hoje = getHojeRecifeISO();
  if (limpa < hoje) {
    throw new AppError(
      "Não é permitido registrar alterações para datas passadas. Escolha hoje ou uma data futura.",
      400,
    );
  }
  return limpa;
};

const geocodificarFallbackServidor = async (endereco) => {
  try {
    const base = String(endereco || "").trim();
    if (!base) return null;
    const termo = /recife|pe\b|pernambuco/i.test(base)
      ? base
      : `${base}, Recife - PE, Brasil`;
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&q=${encodeURIComponent(termo)}`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "FillmoreTransporteEscolar/2.0 (recife-pe)",
        "Accept-Language": "pt-BR",
      },
    });
    if (!res.ok) return null;
    const lista = await res.json();
    if (Array.isArray(lista) && lista.length > 0) {
      const lat = Number.parseFloat(lista[0].lat);
      const lng = Number.parseFloat(lista[0].lon);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        return { latitude: lat, longitude: lng };
      }
    }
  } catch {
    // fallback silencioso
  }
  return null;
};

// Verifica se o usuário autenticado tem permissão para ler dados do aluno
const verificarAcessoAoAluno = async (alunoId, req) => {
  const aluno = await alunoService.getAlunoById(alunoId);

  if (!aluno) {
    throw new AppError("Aluno não encontrado.", 404);
  }

  if (req.user?.tipo === "RESPONSAVEL") {
    if (aluno.responsavelId !== req.user.responsavel?.id) {
      throw new AppError(
        "Acesso não autorizado às viagens deste aluno.",
        403,
      );
    }
    return aluno;
  }

  if (req.user?.tipo === "MOTORISTA") {
    const motoristaId = req.user.motorista?.id;
    const pertenceAoMotorista =
      aluno.rotaIda?.motoristaId === motoristaId ||
      aluno.rotaVolta?.motoristaId === motoristaId;

    if (!motoristaId || !pertenceAoMotorista) {
      throw new AppError("Você não tem acesso às viagens deste aluno.", 403);
    }
    return aluno;
  }

  throw new AppError("Você não tem permissão para acessar este recurso.", 403);
};

// Verifica permissão para criar, alterar ou excluir cancelamento de viagem (Responsável ou Motorista)
const verificarPermissaoGerenciamento = async (alunoId, req) => {
  const aluno = await verificarAcessoAoAluno(alunoId, req);

  if (req.user?.tipo === "RESPONSAVEL") {
    if (aluno.responsavelId !== req.user.responsavel?.id) {
      throw new AppError(
        "Apenas o responsável pelo aluno pode gerenciar cancelamentos.",
        403,
      );
    }
    return aluno;
  }

  if (req.user?.tipo === "MOTORISTA") {
    return aluno;
  }

  throw new AppError("Você não tem permissão para gerenciar viagens.", 403);
};

// Lista os cancelamentos de viagem de um aluno
const getViagensDoAluno = async (req, res) => {
  const { alunoId } = req.params;
  const { data } = req.query;

  await verificarAcessoAoAluno(alunoId, req);

  const viagens = await viagemService.getViagensDoAluno(alunoId, { data });

  return res.status(200).send(viagens);
};

// Busca cancelamento por ID
const getViagem = async (req, res) => {
  const { alunoId, id } = req.params;

  await verificarAcessoAoAluno(alunoId, req);

  const viagem = await viagemService.getViagemById(id);

  if (!viagem || viagem.alunoId !== alunoId) {
    throw new AppError("Cancelamento de viagem não encontrado.", 404);
  }

  return res.status(200).send(viagem);
};

// Registra cancelamento de viagem
const createViagem = async (req, res) => {
  const { alunoId } = req.params;
  const {
    data,
    turnoCancelado,
    sentidoCancelado,
    canceladaPeloResponsavel,
    motivoCancelamento,
  } = req.body || {};

  const aluno = await verificarPermissaoGerenciamento(alunoId, req);

  if (!data || !turnoCancelado) {
    throw new AppError("Data e turno cancelado são obrigatórios.", 400);
  }

  await validarAlunoTemTransporteNaData(
    aluno,
    data,
    turnoCancelado,
    sentidoCancelado || "AMBOS",
  );

  const ehResponsavel = req.user?.tipo === "RESPONSAVEL";

  const viagem = await viagemService.createViagem(alunoId, {
    data,
    turnoCancelado,
    sentidoCancelado,
    canceladaPeloResponsavel:
      canceladaPeloResponsavel !== undefined
        ? canceladaPeloResponsavel
        : ehResponsavel,
    motivoCancelamento,
  });

  return res.status(201).send(viagem);
};

// Atualiza cancelamento de viagem
const updateViagem = async (req, res) => {
  const { alunoId, id } = req.params;

  await verificarPermissaoGerenciamento(alunoId, req);

  const existente = await viagemService.getViagemById(id);

  if (!existente || existente.alunoId !== alunoId) {
    throw new AppError("Cancelamento de viagem não encontrado.", 404);
  }

  const atualizada = await viagemService.updateViagem(id, req.body || {});

  return res.status(200).send(atualizada);
};

// Exclui cancelamento de viagem
const deleteViagem = async (req, res) => {
  const { alunoId, id } = req.params;

  await verificarPermissaoGerenciamento(alunoId, req);

  const existente = await viagemService.getViagemById(id);

  if (!existente || existente.alunoId !== alunoId) {
    throw new AppError("Cancelamento de viagem não encontrado.", 404);
  }

  await viagemService.deleteViagem(id);

  return res.status(204).send();
};

// --- Endpoints Públicos para Link Rápido do Responsável via WhatsApp ---

const getViagensPublico = async (req, res) => {
  const { alunoId } = req.params;
  const { data, meta } = req.query;

  const aluno = await alunoService.getAlunoById(alunoId);
  if (!aluno) {
    throw new AppError("Aluno não encontrado.", 404);
  }

  const hoje = getHojeRecifeISO();
  const viagensTodas = await viagemService.getViagensDoAluno(alunoId, { data });
  const viagensAtivas = Array.isArray(viagensTodas)
    ? viagensTodas
        .filter((v) => String(v.data).slice(0, 10) >= hoje)
        .sort((a, b) => String(a.data).localeCompare(String(b.data)))
    : [];

  const pontuaisAtivas = (
    Array.isArray(aluno.alteracoesPontuais) ? aluno.alteracoesPontuais : []
  )
    .filter((p) => p && String(p.data || "").slice(0, 10) >= hoje)
    .sort((a, b) => String(a.data).localeCompare(String(b.data)));

  if (String(meta) === "1" || String(meta) === "true") {
    const prog = await rotaService.obterProgramacaoSemanalAluno(aluno);

    return res.status(200).send({
      hojeServidor: hoje,
      aluno: {
        id: aluno.id,
        nome: aluno.nome,
        escola: aluno.escola,
        modalidade: aluno.modalidade || "IDA_E_VOLTA",
        enderecoEmbarque: aluno.enderecoEmbarque || null,
        enderecoDesembarque: aluno.enderecoDesembarque || null,
        turnoRotaIda: aluno.rotaIda?.turno || null,
        turnoRotaVolta: aluno.rotaVolta?.turno || null,
        turnosVinculados: prog.turnosVinculados,
        diasComTransporte: prog.diasComTransporte,
        programacaoSemanal: prog.programacaoSemanal,
      },
      viagens: viagensAtivas,
      alteracoesPontuais: pontuaisAtivas,
    });
  }

  return res.status(200).send(viagensAtivas);
};

const createViagemPublico = async (req, res) => {
  const { alunoId } = req.params;
  const { data, turnoCancelado, sentidoCancelado, motivoCancelamento } =
    req.body || {};

  const aluno = await alunoService.getAlunoById(alunoId);
  if (!aluno) {
    throw new AppError("Aluno não encontrado.", 404);
  }

  const dataValida = validarDataHojeOuFutura(data);
  const turnoParaValidar = turnoCancelado || "AMBOS";
  const sentidoParaValidar = sentidoCancelado || "AMBOS";

  await validarAlunoTemTransporteNaData(
    aluno,
    dataValida,
    turnoParaValidar,
    sentidoParaValidar,
  );

  const viagem = await viagemService.createViagem(alunoId, {
    data: dataValida,
    turnoCancelado: turnoParaValidar,
    sentidoCancelado,
    canceladaPeloResponsavel: true,
    motivoCancelamento:
      motivoCancelamento || "Avisado pelo responsável via link do WhatsApp",
  });

  return res.status(201).send(viagem);
};

const deleteViagemPublico = async (req, res) => {
  const { alunoId, id } = req.params;

  const existente = await viagemService.getViagemById(id);
  if (!existente || existente.alunoId !== alunoId) {
    throw new AppError("Cancelamento de viagem não encontrado.", 404);
  }

  await viagemService.deleteViagem(id);
  return res.status(204).send();
};

const salvarEnderecoUrgenciaPublico = async (req, res) => {
  const { alunoId } = req.params;
  const { data, turno, sentido, endereco, observacao, latitude, longitude } =
    req.body || {};

  const aluno = await models.Aluno.findByPk(alunoId);
  if (!aluno) {
    throw new AppError("Aluno não encontrado.", 404);
  }

  const dataValida = validarDataHojeOuFutura(data);
  const enderecoLimpo = String(endereco || "").trim();
  if (enderecoLimpo.length < 4) {
    throw new AppError("Informe o endereço completo para a alteração pontual.", 400);
  }

  let turnoNorm = String(turno || "AMBOS").toUpperCase();
  if (turnoNorm !== "MANHA" && turnoNorm !== "TARDE") {
    turnoNorm = "AMBOS";
  }

  let sentidoNorm = String(sentido || "AMBOS").toUpperCase();
  if (sentidoNorm !== "IDA" && sentidoNorm !== "VOLTA") {
    sentidoNorm = "AMBOS";
  }
  if (aluno.modalidade === "APENAS_IDA") sentidoNorm = "IDA";
  if (aluno.modalidade === "APENAS_VOLTA") sentidoNorm = "VOLTA";

  await validarAlunoTemTransporteNaData(aluno, dataValida, turnoNorm, sentidoNorm);

  let latFinal =
    latitude !== null && latitude !== undefined && latitude !== ""
      ? Number(latitude)
      : null;
  let lngFinal =
    longitude !== null && longitude !== undefined && longitude !== ""
      ? Number(longitude)
      : null;

  if (!Number.isFinite(latFinal) || !Number.isFinite(lngFinal)) {
    const geo = await geocodificarFallbackServidor(enderecoLimpo);
    latFinal = geo?.latitude ?? null;
    lngFinal = geo?.longitude ?? null;
  }

  const hoje = getHojeRecifeISO();
  const atuais = (
    Array.isArray(aluno.alteracoesPontuais) ? aluno.alteracoesPontuais : []
  ).filter((p) => p && String(p.data || "").slice(0, 10) >= hoje);

  // Substitui alteração existente na mesma data + turno + sentido
  const restantes = atuais.filter((p) => {
    if (String(p.data).slice(0, 10) !== dataValida) return true;
    const pt = String(p.turno || "AMBOS").toUpperCase();
    const mesmoTurno = turnoNorm === "AMBOS" || pt === "AMBOS" || pt === turnoNorm;
    if (!mesmoTurno) return true;
    if (sentidoNorm === "AMBOS" || p.sentido === "AMBOS") return false;
    return p.sentido !== sentidoNorm;
  });

  const novoItem = {
    id: `urg-${Date.now()}`,
    data: dataValida,
    turno: turnoNorm,
    sentido: sentidoNorm,
    apelido: observacao
      ? `Urgência (${String(observacao).trim()})`
      : "Urgência avisada pelo responsável",
    endereco: enderecoLimpo,
    latitude: latFinal,
    longitude: lngFinal,
    criadoEm: new Date().toISOString(),
  };

  const novaLista = [...restantes, novoItem].sort((a, b) =>
    String(a.data).localeCompare(String(b.data)),
  );

  await aluno.update({ alteracoesPontuais: novaLista });

  // Recalcula rotas vinculadas de hoje automaticamente se aplicável
  try {
    if (dataValida === hoje) {
      const vinculos = rotaService.extrairVinculosEfetivos(aluno);
      for (const v of vinculos) {
        if (v.ida && (sentidoNorm === "IDA" || sentidoNorm === "AMBOS")) {
          await rotaService.otimizarRota(v.rotaId, null, {
            data: dataValida,
            sentido: "IDA",
            salvarNoBanco: true,
          });
        }
        if (v.volta && (sentidoNorm === "VOLTA" || sentidoNorm === "AMBOS")) {
          await rotaService.otimizarRota(v.rotaId, null, {
            data: dataValida,
            sentido: "VOLTA",
            salvarNoBanco: true,
          });
        }
      }
    }

    const sentidoTexto =
      sentidoNorm === "IDA"
        ? "só na ida"
        : sentidoNorm === "VOLTA"
          ? "só na volta"
          : "na ida e na volta";
    const turnoTexto =
      turnoNorm === "MANHA"
        ? " • Manhã"
        : turnoNorm === "TARDE"
          ? " • Tarde"
          : "";
    await models.Notificacao.create({
      alunoId,
      tipo: "GERAL",
      mensagem: `📍 Endereço temporário de ${aluno.nome} em ${dataValida}${turnoTexto} (${sentidoTexto}): ${enderecoLimpo}`,
    });
  } catch (err) {
    console.error("Aviso ao recalcular/notificar urgência de endereço:", err?.message || err);
  }

  return res.status(201).send(novoItem);
};

const removerEnderecoUrgenciaPublico = async (req, res) => {
  const { alunoId, id } = req.params;

  const aluno = await models.Aluno.findByPk(alunoId);
  if (!aluno) {
    throw new AppError("Aluno não encontrado.", 404);
  }

  const atuais = Array.isArray(aluno.alteracoesPontuais)
    ? aluno.alteracoesPontuais
    : [];
  const filtradas = atuais.filter((p) => p && String(p.id) !== String(id));

  await aluno.update({ alteracoesPontuais: filtradas });
  return res.status(204).send();
};

export default {
  getViagensDoAluno,
  getViagem,
  createViagem,
  updateViagem,
  deleteViagem,
  getViagensPublico,
  createViagemPublico,
  deleteViagemPublico,
  salvarEnderecoUrgenciaPublico,
  removerEnderecoUrgenciaPublico,
};
