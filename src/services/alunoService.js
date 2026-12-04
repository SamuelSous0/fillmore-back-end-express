import { Op } from "sequelize";
import models from "../models/index.js";
import { AppError } from "../utils/index.js";
import rotaService from "./rotaService.js";

const normalizarAgendaEnderecos = (agenda) => {
  if (!Array.isArray(agenda)) return [];
  return agenda
    .filter((item) => item && typeof item === "object" && String(item.endereco || "").trim())
    .map((item, idx) => {
      const diasRaw = Array.isArray(item.diasSemana)
        ? item.diasSemana
        : item.diaSemana !== undefined
          ? [item.diaSemana]
          : [];
      const diasSemana = [
        ...new Set(
          diasRaw
            .map((d) => Number(d))
            .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6),
        ),
      ];
      const sentidoUpper = String(item.sentido || "AMBOS").toUpperCase();
      const sentido =
        sentidoUpper === "IDA" || sentidoUpper === "VOLTA"
          ? sentidoUpper
          : "AMBOS";
      const lat =
        item.latitude !== null && item.latitude !== undefined && item.latitude !== ""
          ? Number(item.latitude)
          : null;
      const lng =
        item.longitude !== null && item.longitude !== undefined && item.longitude !== ""
          ? Number(item.longitude)
          : null;

      return {
        id: String(item.id || `regra-${Date.now()}-${idx}`),
        diasSemana,
        sentido,
        apelido: item.apelido ? String(item.apelido).trim() : null,
        endereco: String(item.endereco).trim(),
        latitude: lat !== null && !Number.isNaN(lat) ? lat : null,
        longitude: lng !== null && !Number.isNaN(lng) ? lng : null,
      };
    })
    .filter((item) => item.diasSemana.length > 0);
};

const getAlunoIncludes = () => [
  {
    model: models.Responsavel,
    as: "responsavel",
    include: [
      {
        model: models.User,
        as: "usuario",
        attributes: ["id", "nome", "email", "telefone"],
      },
    ],
  },
  { model: models.Rota, as: "rotaIda" },
  { model: models.Rota, as: "rotaVolta" },
];

const getAlunos = async (filtro = {}) => {
  return await models.Aluno.findAll({
    where: filtro,
    include: getAlunoIncludes(),
  });
};

const getAlunoById = async (id) => {
  return await models.Aluno.findByPk(id, {
    include: getAlunoIncludes(),
  });
};

const createAluno = async (data) => {
  const responsavel = await models.Responsavel.findByPk(data.responsavelId);
  if (!responsavel) {
    throw new AppError("Responsável informado não foi encontrado.", 404);
  }

  const modalidade = data.modalidade || "IDA_E_VOLTA";
  const rotaIdaFinal = modalidade === "APENAS_VOLTA" ? null : (data.rotaIdaId || null);
  const rotaVoltaFinal = modalidade === "APENAS_IDA" ? null : (data.rotaVoltaId || null);

  if (rotaIdaFinal) {
    await rotaService.validarCapacidadeRota(rotaIdaFinal, "IDA");
  }
  if (rotaVoltaFinal) {
    await rotaService.validarCapacidadeRota(rotaVoltaFinal, "VOLTA");
  }

  const aluno = await models.Aluno.create({
    nome: data.nome,
    escola: data.escola,
    responsavelId: data.responsavelId,
    modalidade,
    enderecoEmbarque: data.enderecoEmbarque || null,
    latitudeEmbarque: data.latitudeEmbarque !== undefined ? data.latitudeEmbarque : null,
    longitudeEmbarque: data.longitudeEmbarque !== undefined ? data.longitudeEmbarque : null,
    enderecoDesembarque: data.enderecoDesembarque || null,
    latitudeDesembarque: data.latitudeDesembarque !== undefined ? data.latitudeDesembarque : null,
    longitudeDesembarque: data.longitudeDesembarque !== undefined ? data.longitudeDesembarque : null,
    rotaIdaId: rotaIdaFinal,
    ordemNaRotaIda: rotaIdaFinal && data.ordemNaRotaIda !== undefined ? data.ordemNaRotaIda : null,
    rotaVoltaId: rotaVoltaFinal,
    ordemNaRotaVolta: rotaVoltaFinal && data.ordemNaRotaVolta !== undefined ? data.ordemNaRotaVolta : null,
    nomeContatoEntrega: data.nomeContatoEntrega || null,
    telefoneContatoEntrega: data.telefoneContatoEntrega || null,
    diaVencimentoMensalidade:
      data.diaVencimentoMensalidade !== undefined ? data.diaVencimentoMensalidade : null,
    agendaEnderecos: normalizarAgendaEnderecos(data.agendaEnderecos),
  });

  return await getAlunoById(aluno.id);
};

const updateAluno = async (id, data, existingAluno = null) => {
  const aluno = existingAluno || (await models.Aluno.findByPk(id));
  if (!aluno) {
    return null;
  }

  if (data.responsavelId && data.responsavelId !== aluno.responsavelId) {
    const responsavel = await models.Responsavel.findByPk(data.responsavelId);
    if (!responsavel) {
      throw new AppError("Responsável informado não foi encontrado.", 404);
    }
  }

  if (data.rotaIdaId && data.rotaIdaId !== aluno.rotaIdaId) {
    await rotaService.validarCapacidadeRota(data.rotaIdaId, "IDA", aluno.id);
  }
  if (data.rotaVoltaId && data.rotaVoltaId !== aluno.rotaVoltaId) {
    await rotaService.validarCapacidadeRota(data.rotaVoltaId, "VOLTA", aluno.id);
  }

  const updateData = {};
  if (data.nome !== undefined) updateData.nome = data.nome;
  if (data.escola !== undefined) updateData.escola = data.escola;
  if (data.responsavelId !== undefined) updateData.responsavelId = data.responsavelId;
  if (data.modalidade !== undefined) {
    updateData.modalidade = data.modalidade;
    if (data.modalidade === "APENAS_IDA") {
      updateData.rotaVoltaId = null;
      updateData.ordemNaRotaVolta = null;
    } else if (data.modalidade === "APENAS_VOLTA") {
      updateData.rotaIdaId = null;
      updateData.ordemNaRotaIda = null;
    }
  }
  if (data.enderecoEmbarque !== undefined) updateData.enderecoEmbarque = data.enderecoEmbarque;
  if (data.latitudeEmbarque !== undefined) updateData.latitudeEmbarque = data.latitudeEmbarque;
  if (data.longitudeEmbarque !== undefined) updateData.longitudeEmbarque = data.longitudeEmbarque;
  if (data.enderecoDesembarque !== undefined) updateData.enderecoDesembarque = data.enderecoDesembarque;
  if (data.latitudeDesembarque !== undefined) updateData.latitudeDesembarque = data.latitudeDesembarque;
  if (data.longitudeDesembarque !== undefined) updateData.longitudeDesembarque = data.longitudeDesembarque;
  if (data.rotaIdaId !== undefined) updateData.rotaIdaId = data.rotaIdaId;
  if (data.ordemNaRotaIda !== undefined) updateData.ordemNaRotaIda = data.ordemNaRotaIda;
  if (data.rotaVoltaId !== undefined) updateData.rotaVoltaId = data.rotaVoltaId;
  if (data.ordemNaRotaVolta !== undefined) updateData.ordemNaRotaVolta = data.ordemNaRotaVolta;
  if (data.nomeContatoEntrega !== undefined) updateData.nomeContatoEntrega = data.nomeContatoEntrega;
  if (data.telefoneContatoEntrega !== undefined) updateData.telefoneContatoEntrega = data.telefoneContatoEntrega;
  if (data.diaVencimentoMensalidade !== undefined) updateData.diaVencimentoMensalidade = data.diaVencimentoMensalidade;
  if (data.agendaEnderecos !== undefined) {
    updateData.agendaEnderecos = normalizarAgendaEnderecos(data.agendaEnderecos);
  }

  if (Object.keys(updateData).length > 0) {
    await aluno.update(updateData);
  }

  return await getAlunoById(id);
};

const deleteAluno = async (id, existingAluno = null) => {
  const aluno = existingAluno || (await models.Aluno.findByPk(id));
  if (!aluno) {
    return false;
  }

  await aluno.destroy();
  return true;
};

const associarAlunoARota = async (alunoId, rotaId, options = {}) => {
  const aluno = await models.Aluno.findByPk(alunoId);
  if (!aluno) {
    throw new AppError("Aluno não encontrado.", 404);
  }

  const rota = await models.Rota.findByPk(rotaId);
  if (!rota) {
    throw new AppError("Rota não encontrada.", 404);
  }

  let trajeto = options.tipoTrajeto ? String(options.tipoTrajeto).toUpperCase() : null;
  if (!trajeto) {
    if (aluno.modalidade === "APENAS_IDA") trajeto = "IDA";
    else if (aluno.modalidade === "APENAS_VOLTA") trajeto = "VOLTA";
    else trajeto = "AMBOS";
  }

  if (aluno.modalidade === "APENAS_IDA" && trajeto === "VOLTA") {
    throw new AppError(
      "Este aluno possui modalidade Só Ida e não pode ser vinculado ao trajeto de Volta.",
      400,
    );
  }
  if (aluno.modalidade === "APENAS_VOLTA" && trajeto === "IDA") {
    throw new AppError(
      "Este aluno possui modalidade Só Volta e não pode ser vinculado ao trajeto de Ida.",
      400,
    );
  }

  if (trajeto === "AMBOS") {
    if (aluno.modalidade === "APENAS_IDA") trajeto = "IDA";
    if (aluno.modalidade === "APENAS_VOLTA") trajeto = "VOLTA";
  }

  const vaiIda = trajeto === "IDA" || trajeto === "AMBOS";
  const vaiVolta = trajeto === "VOLTA" || trajeto === "AMBOS";

  if (vaiIda) {
    await rotaService.validarCapacidadeRota(rota.id, "IDA", aluno.id);
  }
  if (vaiVolta) {
    await rotaService.validarCapacidadeRota(rota.id, "VOLTA", aluno.id);
  }

  const updateData = {};
  if (vaiIda) {
    updateData.rotaIdaId = rota.id;
    if (options.ordemNaRota !== undefined) {
      updateData.ordemNaRotaIda = options.ordemNaRota;
    }
  }
  if (vaiVolta) {
    updateData.rotaVoltaId = rota.id;
    if (options.ordemNaRota !== undefined) {
      updateData.ordemNaRotaVolta = options.ordemNaRota;
    }
  }

  await aluno.update(updateData);

  if (options.ordemNaRota === undefined) {
    if (vaiIda) {
      await rotaService.otimizarRota(rota.id, null, {
        sentido: "IDA",
        salvarNoBanco: true,
      });
    }
    if (vaiVolta) {
      await rotaService.otimizarRota(rota.id, null, {
        sentido: "VOLTA",
        salvarNoBanco: true,
      });
    }
  }

  return await getAlunoById(aluno.id);
};

const desassociarAlunoDaRota = async (alunoId, rotaId, options = {}) => {
  const aluno = await models.Aluno.findByPk(alunoId);
  if (!aluno) {
    throw new AppError("Aluno não encontrado.", 404);
  }

  const sentidoAlvo = options.sentido ? String(options.sentido).toUpperCase() : "AMBOS";
  const updateData = {};

  if ((sentidoAlvo === "IDA" || sentidoAlvo === "AMBOS") && aluno.rotaIdaId === rotaId) {
    updateData.rotaIdaId = null;
    updateData.ordemNaRotaIda = null;
  }
  if ((sentidoAlvo === "VOLTA" || sentidoAlvo === "AMBOS") && aluno.rotaVoltaId === rotaId) {
    updateData.rotaVoltaId = null;
    updateData.ordemNaRotaVolta = null;
  }

  if (Object.keys(updateData).length === 0) {
    throw new AppError("O aluno informado não está associado a esta rota.", 400);
  }

  await aluno.update(updateData);
  await rotaService.otimizarRota(rotaId, null, { sentido: "IDA", salvarNoBanco: true });
  await rotaService.otimizarRota(rotaId, null, { sentido: "VOLTA", salvarNoBanco: true });

  return await getAlunoById(aluno.id);
};

const getAlunosByRota = async (rotaId) => {
  const rota = await models.Rota.findByPk(rotaId);
  if (!rota) {
    throw new AppError("Rota não encontrada.", 404);
  }

  return await models.Aluno.findAll({
    where: {
      [Op.or]: [{ rotaIdaId: rotaId }, { rotaVoltaId: rotaId }],
    },
    include: getAlunoIncludes(),
  });
};

const getAlunosByResponsavel = async (responsavelId) => {
  const responsavel = await models.Responsavel.findByPk(responsavelId);
  if (!responsavel) {
    throw new AppError("Responsável não encontrado.", 404);
  }

  return await models.Aluno.findAll({
    where: { responsavelId },
    include: getAlunoIncludes(),
  });
};

export default {
  getAlunos,
  getAlunoById,
  createAluno,
  updateAluno,
  deleteAluno,
  associarAlunoARota,
  desassociarAlunoDaRota,
  getAlunosByRota,
  getAlunosByResponsavel,
};
