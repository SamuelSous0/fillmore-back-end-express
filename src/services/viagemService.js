import { Op } from "sequelize";
import models from "../models/index.js";
import { AppError } from "../utils/index.js";
import rotaService, {
  extrairVinculosEfetivos,
  obterViagensProgramadasNaData,
} from "./rotaService.js";

const NOMES_DIAS_PT = [
  "domingo",
  "segunda-feira",
  "terça-feira",
  "quarta-feira",
  "quinta-feira",
  "sexta-feira",
  "sábado",
];

// Garante que não seja possível cancelar (ou registrar urgência) em um dia, turno ou sentido
// em que o aluno não tem viagem programada nas suas rotas vinculadas
export const validarViagemProgramadaDoAluno = async (
  aluno,
  dataISO,
  turnoSolicitado = "AMBOS",
  sentidoSolicitado = "AMBOS",
) => {
  const vinculos = extrairVinculosEfetivos(aluno);
  let sentidoNorm = String(sentidoSolicitado || "AMBOS").toUpperCase();
  if (sentidoNorm !== "IDA" && sentidoNorm !== "VOLTA") sentidoNorm = "AMBOS";

  let turnoNorm = String(turnoSolicitado || "AMBOS").toUpperCase();
  if (turnoNorm !== "MANHA" && turnoNorm !== "TARDE") turnoNorm = "AMBOS";

  // Se o aluno ainda não tiver rotas vinculadas no banco (ex.: testes isolados de API sem rota), permite
  if (vinculos.length === 0) {
    return { turnoFinal: turnoNorm, sentidoFinal: sentidoNorm };
  }

  const rotasIds = [...new Set(vinculos.map((v) => v.rotaId))];
  const rotasDoAluno = await models.Rota.findAll({
    where: { id: rotasIds },
  });

  const prog = obterViagensProgramadasNaData(aluno, rotasDoAluno, dataISO);
  const nomeDia = NOMES_DIAS_PT[prog.diaSemana] || "esta data";

  if (!prog.temAlgumaViagem) {
    throw new AppError(
      `O aluno não possui viagem de van programada para ${nomeDia} (${dataISO}).`,
      400,
    );
  }

  if (turnoNorm === "MANHA" && !prog.turnosDisponiveis.includes("MANHA")) {
    throw new AppError(
      `O aluno não possui viagem no turno da Manhã em ${nomeDia} (${dataISO}).`,
      400,
    );
  }

  if (turnoNorm === "TARDE" && !prog.turnosDisponiveis.includes("TARDE")) {
    throw new AppError(
      `O aluno não possui viagem no turno da Tarde em ${nomeDia} (${dataISO}).`,
      400,
    );
  }

  const disp = prog.sentidosPorTurno[turnoNorm] || prog.sentidosPorTurno.AMBOS;
  if (sentidoNorm === "IDA" && !disp.ida) {
    throw new AppError(
      `O aluno não possui viagem de Ida programada neste turno em ${nomeDia}.`,
      400,
    );
  }
  if (sentidoNorm === "VOLTA" && !disp.volta) {
    throw new AppError(
      `O aluno não possui viagem de Volta programada neste turno em ${nomeDia}.`,
      400,
    );
  }

  // Se pediu AMBOS num dia/turno em que o aluno só tem um dos sentidos (ex.: Só Volta), ajusta para o sentido real
  if (sentidoNorm === "AMBOS") {
    if (disp.ida && !disp.volta) sentidoNorm = "IDA";
    else if (!disp.ida && disp.volta) sentidoNorm = "VOLTA";
  }

  return { turnoFinal: turnoNorm, sentidoFinal: sentidoNorm };
};

// Lista os cancelamentos de viagem de um aluno.
const getViagensDoAluno = async (alunoId, { data } = {}) => {
  const where = { alunoId };

  if (data) {
    where.data = data;
  }

  return await models.ViagemDiaria.findAll({
    where,
    include: [
      {
        model: models.Aluno,
        as: "aluno",
        attributes: ["id", "nome", "escola", "modalidade"],
      },
    ],
    order: [["data", "DESC"]],
  });
};

// Busca cancelamento de viagem por ID.
const getViagemById = async (id) => {
  return await models.ViagemDiaria.findByPk(id, {
    include: [
      {
        model: models.Aluno,
        as: "aluno",
        attributes: [
          "id",
          "nome",
          "escola",
          "modalidade",
          "responsavelId",
          "rotaIdaId",
          "rotaVoltaId",
        ],
      },
    ],
  });
};

// Registra cancelamento de viagem pelo responsável (ou motorista), validando se há aula na data/turno/sentido
const createViagem = async (alunoId, dados) => {
  const aluno = await models.Aluno.findByPk(alunoId);

  if (!aluno) {
    throw new AppError("Aluno não encontrado.", 404);
  }

  const {
    data,
    turnoCancelado,
    sentidoCancelado,
    canceladaPeloResponsavel,
    motivoCancelamento,
  } = dados;

  if (!data || !turnoCancelado) {
    throw new AppError("Data e turno cancelado são obrigatórios.", 400);
  }

  const { turnoFinal, sentidoFinal } = await validarViagemProgramadaDoAluno(
    aluno,
    data,
    turnoCancelado,
    sentidoCancelado,
  );

  // Verifica se já existe cancelamento para esta data e turno compatível
  const existente = await models.ViagemDiaria.findOne({
    where: {
      alunoId,
      data,
      turnoCancelado:
        turnoFinal === "AMBOS"
          ? { [Op.in]: ["MANHA", "TARDE", "AMBOS"] }
          : { [Op.in]: [turnoFinal, "AMBOS"] },
    },
  });

  if (existente) {
    const novoTurnoCombinado =
      existente.turnoCancelado === turnoFinal ? turnoFinal : "AMBOS";

    return await existente.update({
      turnoCancelado: novoTurnoCombinado,
      sentidoCancelado: sentidoFinal,
      ...(motivoCancelamento ? { motivoCancelamento } : {}),
    });
  }

  const viagem = await models.ViagemDiaria.create({
    alunoId,
    data,
    turnoCancelado: turnoFinal,
    sentidoCancelado: sentidoFinal,
    canceladaPeloResponsavel:
      canceladaPeloResponsavel !== undefined ? canceladaPeloResponsavel : true,
    motivoCancelamento: motivoCancelamento || null,
  });

  try {
    const turnoTexto =
      turnoFinal === "AMBOS"
        ? "dia todo"
        : turnoFinal === "MANHA"
          ? "turno da manhã"
          : "turno da tarde";
    const sentidoTexto =
      sentidoFinal === "IDA"
        ? "só na ida"
        : sentidoFinal === "VOLTA"
          ? "só na volta"
          : "ida e volta";

    const motivoTexto = motivoCancelamento
      ? ` Motivo: ${motivoCancelamento}.`
      : "";

    await models.Notificacao.create({
      alunoId,
      tipo: "VIAGEM_CANCELADA",
      mensagem: `A viagem de ${aluno.nome} do dia ${data} (${turnoTexto} • ${sentidoTexto}) foi cancelada.${motivoTexto}`,
    });
  } catch (err) {
    console.error("Erro ao gerar notificação de cancelamento de viagem:", err);
  }

  return viagem;
};

// Atualiza cancelamento de viagem.
const updateViagem = async (id, dados) => {
  const viagem = await models.ViagemDiaria.findByPk(id);

  if (!viagem) {
    throw new AppError("Cancelamento de viagem não encontrado.", 404);
  }

  const {
    data,
    turnoCancelado,
    sentidoCancelado,
    canceladaPeloResponsavel,
    motivoCancelamento,
  } = dados;

  return await viagem.update({
    ...(data !== undefined && { data }),
    ...(turnoCancelado !== undefined && { turnoCancelado }),
    ...(sentidoCancelado !== undefined && {
      sentidoCancelado: String(sentidoCancelado).toUpperCase(),
    }),
    ...(canceladaPeloResponsavel !== undefined && { canceladaPeloResponsavel }),
    ...(motivoCancelamento !== undefined && { motivoCancelamento }),
  });
};

// Exclui cancelamento de viagem (reativa a viagem).
const deleteViagem = async (id) => {
  const viagem = await models.ViagemDiaria.findByPk(id);

  if (!viagem) {
    throw new AppError("Cancelamento de viagem não encontrado.", 404);
  }

  await viagem.destroy();
  return true;
};

export default {
  getViagensDoAluno,
  getViagemById,
  createViagem,
  updateViagem,
  deleteViagem,
  validarViagemProgramadaDoAluno,
};
