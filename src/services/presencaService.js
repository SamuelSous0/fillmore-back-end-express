import models from "../models/index.js";
import { AppError } from "../utils/index.js";

const normalizarSentido = (sentido) =>
  String(sentido || "IDA").toUpperCase() === "VOLTA" ? "VOLTA" : "IDA";

// Lista presenças de um aluno, com filtro opcional por data, turno e sentido.
const getPresencasDoAluno = async (alunoId, { data, turno, sentido } = {}) => {
  const where = { alunoId };

  if (data) {
    where.data = data;
  }

  if (turno) {
    where.turno = turno;
  }

  if (sentido) {
    where.sentido = normalizarSentido(sentido);
  }

  return await models.Presenca.findAll({
    where,
    include: [
      {
        model: models.Aluno,
        as: "aluno",
        attributes: ["id", "nome", "escola"],
      },
    ],
    order: [
      ["data", "DESC"],
      ["turno", "ASC"],
    ],
  });
};

// Busca uma presença por ID.
const getPresencaById = async (id) => {
  return await models.Presenca.findByPk(id, {
    include: [
      {
        model: models.Aluno,
        as: "aluno",
        attributes: [
          "id",
          "nome",
          "escola",
          "responsavelId",
          "rotaIdaId",
          "rotaVoltaId",
        ],
      },
    ],
  });
};

// Cria uma presença para o aluno (separada por sentido IDA ou VOLTA).
const createPresenca = async (alunoId, dados) => {
  const aluno = await models.Aluno.findByPk(alunoId);

  if (!aluno) {
    throw new AppError("Aluno não encontrado.", 404);
  }

  const { data, turno, sentido, embarcou, horarioEmbarque } = dados;

  if (!data || !turno) {
    throw new AppError("Data e turno são obrigatórios.", 400);
  }

  const sentidoEfetivo = normalizarSentido(sentido);

  // Verifica se já existe registro de presença nesta data, turno e sentido para este aluno
  const candidatas = await models.Presenca.findAll({
    where: { alunoId, data, turno },
  });
  const existente = candidatas.find(
    (p) => normalizarSentido(p.sentido) === sentidoEfetivo,
  );

  if (existente) {
    return await existente.update({
      embarcou: embarcou !== undefined ? embarcou : true,
      horarioEmbarque: horarioEmbarque !== undefined ? horarioEmbarque : existente.horarioEmbarque,
      sentido: sentidoEfetivo,
    });
  }

  return await models.Presenca.create({
    alunoId,
    data,
    turno,
    sentido: sentidoEfetivo,
    embarcou: embarcou !== undefined ? embarcou : true,
    horarioEmbarque: horarioEmbarque || null,
  });
};

// Atualiza uma presença.
const updatePresenca = async (id, dados) => {
  const presenca = await models.Presenca.findByPk(id);

  if (!presenca) {
    throw new AppError("Registro de presença não encontrado.", 404);
  }

  const { data, turno, sentido, embarcou, horarioEmbarque } = dados;

  return await presenca.update({
    ...(data !== undefined && { data }),
    ...(turno !== undefined && { turno }),
    ...(sentido !== undefined && { sentido: normalizarSentido(sentido) }),
    ...(embarcou !== undefined && { embarcou }),
    ...(horarioEmbarque !== undefined && { horarioEmbarque }),
  });
};

// Exclui uma presença.
const deletePresenca = async (id) => {
  const presenca = await models.Presenca.findByPk(id);

  if (!presenca) {
    throw new AppError("Registro de presença não encontrado.", 404);
  }

  await presenca.destroy();
  return true;
};

export default {
  getPresencasDoAluno,
  getPresencaById,
  createPresenca,
  updatePresenca,
  deletePresenca,
};
