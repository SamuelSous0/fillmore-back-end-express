import { Op } from "sequelize";
import models from "../models/index.js";
import { AppError } from "../utils/index.js";

const normalizarSentidoCancelado = (valor, modalidadeAluno) => {
  if (modalidadeAluno === "APENAS_IDA") return "IDA";
  if (modalidadeAluno === "APENAS_VOLTA") return "VOLTA";
  const s = String(valor || "AMBOS").toUpperCase();
  if (s === "IDA" || s === "VOLTA") return s;
  return "AMBOS";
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

// Registra cancelamento de viagem pelo responsável (ou motorista), suportando IDA, VOLTA ou AMBOS.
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

  const sentidoEfetivo = normalizarSentidoCancelado(
    sentidoCancelado,
    aluno.modalidade,
  );

  // Verifica se já existe cancelamento para esta data e turno (ou AMBOS)
  const existente = await models.ViagemDiaria.findOne({
    where: {
      alunoId,
      data,
      turnoCancelado: { [Op.in]: [turnoCancelado, "AMBOS"] },
    },
  });

  if (existente) {
    const novoTurnoCombinado =
      existente.turnoCancelado === turnoCancelado ? turnoCancelado : "AMBOS";

    return await existente.update({
      turnoCancelado: novoTurnoCombinado,
      sentidoCancelado: sentidoEfetivo,
      ...(motivoCancelamento ? { motivoCancelamento } : {}),
    });
  }

  const viagem = await models.ViagemDiaria.create({
    alunoId,
    data,
    turnoCancelado,
    sentidoCancelado: sentidoEfetivo,
    canceladaPeloResponsavel:
      canceladaPeloResponsavel !== undefined ? canceladaPeloResponsavel : true,
    motivoCancelamento: motivoCancelamento || null,
  });

  // Emite notificação automática de viagem cancelada
  try {
    const turnoTexto =
      turnoCancelado === "AMBOS"
        ? "dia todo"
        : turnoCancelado === "MANHA"
          ? "turno da manhã"
          : "turno da tarde";
    const sentidoTexto =
      sentidoEfetivo === "IDA"
        ? "só na ida"
        : sentidoEfetivo === "VOLTA"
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
};
