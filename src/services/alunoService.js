import models from "../models/index.js";
import { AppError } from "../utils/index.js";
import rotaService, {
  extrairVinculosEfetivos,
  normalizarDiasSemanaRota,
} from "./rotaService.js";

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
      const turnoUpper = String(item.turno || "TODOS").toUpperCase();
      const turno =
        turnoUpper === "MANHA" || turnoUpper === "TARDE"
          ? turnoUpper
          : "TODOS";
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
        turno,
        sentido,
        apelido: item.apelido ? String(item.apelido).trim() : null,
        endereco: String(item.endereco).trim(),
        latitude: lat !== null && !Number.isNaN(lat) ? lat : null,
        longitude: lng !== null && !Number.isNaN(lng) ? lng : null,
      };
    })
    .filter((item) => item.diasSemana.length > 0);
};

const normalizarCoord = (val) => {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
};

// Mantém rotaIdaId / rotaVoltaId sincronizadas com os vínculos ativos (garante RBAC e compatibilidade legada)
const sincronizarFKsLegadas = (vinculos) => {
  const primeiroIda = vinculos.find((v) => v.ida) || vinculos[0] || null;
  const primeiroVolta = vinculos.find((v) => v.volta) || vinculos[0] || null;

  return {
    rotaIdaId: vinculos.some((v) => v.ida) ? primeiroIda.rotaId : (primeiroVolta ? primeiroVolta.rotaId : null),
    ordemNaRotaIda: vinculos.some((v) => v.ida) ? (primeiroIda?.ordemIda ?? null) : null,
    rotaVoltaId: vinculos.some((v) => v.volta) ? primeiroVolta.rotaId : null,
    ordemNaRotaVolta: vinculos.some((v) => v.volta) ? (primeiroVolta?.ordemVolta ?? null) : null,
  };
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
  const rotaIdaFinal = data.rotaIdaId || null;
  const rotaVoltaFinal = data.rotaVoltaId || null;

  if (rotaIdaFinal) {
    await rotaService.validarCapacidadeRota(rotaIdaFinal, "IDA");
  }
  if (rotaVoltaFinal) {
    await rotaService.validarCapacidadeRota(rotaVoltaFinal, "VOLTA");
  }

  const vinculosIniciais = [];
  if (rotaIdaFinal && rotaVoltaFinal && String(rotaIdaFinal) === String(rotaVoltaFinal)) {
    vinculosIniciais.push({
      rotaId: String(rotaIdaFinal),
      ida: true,
      volta: true,
      diasSemana: null,
      ordemIda: data.ordemNaRotaIda ?? null,
      ordemVolta: data.ordemNaRotaVolta ?? null,
      enderecoIda: null,
      latitudeIda: null,
      longitudeIda: null,
      enderecoVolta: null,
      latitudeVolta: null,
      longitudeVolta: null,
    });
  } else {
    if (rotaIdaFinal) {
      vinculosIniciais.push({
        rotaId: String(rotaIdaFinal),
        ida: true,
        volta: false,
        diasSemana: null,
        ordemIda: data.ordemNaRotaIda ?? null,
        ordemVolta: null,
        enderecoIda: null,
        latitudeIda: null,
        longitudeIda: null,
        enderecoVolta: null,
        latitudeVolta: null,
        longitudeVolta: null,
      });
    }
    if (rotaVoltaFinal) {
      vinculosIniciais.push({
        rotaId: String(rotaVoltaFinal),
        ida: false,
        volta: true,
        diasSemana: null,
        ordemIda: null,
        ordemVolta: data.ordemNaRotaVolta ?? null,
        enderecoIda: null,
        latitudeIda: null,
        longitudeIda: null,
        enderecoVolta: null,
        latitudeVolta: null,
        longitudeVolta: null,
      });
    }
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
    vinculosRotas: Array.isArray(data.vinculosRotas) ? data.vinculosRotas : vinculosIniciais,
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

  const updateData = {};
  if (data.nome !== undefined) updateData.nome = data.nome;
  if (data.escola !== undefined) updateData.escola = data.escola;
  if (data.responsavelId !== undefined) updateData.responsavelId = data.responsavelId;
  // Modalidade no cadastro é apenas sugestão padrão (não apaga vínculos específicos já configurados por rota)
  if (data.modalidade !== undefined) {
    updateData.modalidade = data.modalidade;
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
  if (Array.isArray(data.vinculosRotas)) {
    updateData.vinculosRotas = data.vinculosRotas;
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

// Vincula aluno a uma rota com liberdade total de sentidos (IDA | VOLTA | AMBOS),
// dias específicos opcionais dentro da rota, e endereços específicos opcionais por rota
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

  if (trajeto !== "IDA" && trajeto !== "VOLTA" && trajeto !== "AMBOS") {
    trajeto = "AMBOS";
  }

  const vaiIda = trajeto === "IDA" || trajeto === "AMBOS";
  const vaiVolta = trajeto === "VOLTA" || trajeto === "AMBOS";

  if (vaiIda) {
    await rotaService.validarCapacidadeRota(rota.id, "IDA", aluno.id);
  }
  if (vaiVolta) {
    await rotaService.validarCapacidadeRota(rota.id, "VOLTA", aluno.id);
  }

  const vinculos = extrairVinculosEfetivos(aluno);
  const rotaIdStr = String(rota.id);
  const existenteIdx = vinculos.findIndex((v) => String(v.rotaId) === rotaIdStr);
  const anterior = existenteIdx >= 0 ? vinculos[existenteIdx] : null;

  let diasVinculoFinal = anterior?.diasSemana ?? null;
  if (options.diasSemana !== undefined) {
    if (Array.isArray(options.diasSemana) && options.diasSemana.length > 0) {
      const limpos = normalizarDiasSemanaRota(options.diasSemana, false);
      diasVinculoFinal = limpos.length > 0 ? limpos : null;
    } else {
      diasVinculoFinal = null;
    }
  }

  const novoVinculo = {
    rotaId: rotaIdStr,
    ida: vaiIda,
    volta: vaiVolta,
    diasSemana: diasVinculoFinal,
    ordemIda:
      vaiIda && options.ordemNaRota !== undefined
        ? options.ordemNaRota
        : (anterior?.ordemIda ?? null),
    ordemVolta:
      vaiVolta && options.ordemNaRota !== undefined
        ? options.ordemNaRota
        : (anterior?.ordemVolta ?? null),
    enderecoIda:
      options.enderecoIda !== undefined
        ? (String(options.enderecoIda || "").trim() || null)
        : (anterior?.enderecoIda ?? null),
    latitudeIda:
      options.latitudeIda !== undefined
        ? normalizarCoord(options.latitudeIda)
        : (anterior?.latitudeIda ?? null),
    longitudeIda:
      options.longitudeIda !== undefined
        ? normalizarCoord(options.longitudeIda)
        : (anterior?.longitudeIda ?? null),
    enderecoVolta:
      options.enderecoVolta !== undefined
        ? (String(options.enderecoVolta || "").trim() || null)
        : (anterior?.enderecoVolta ?? null),
    latitudeVolta:
      options.latitudeVolta !== undefined
        ? normalizarCoord(options.latitudeVolta)
        : (anterior?.latitudeVolta ?? null),
    longitudeVolta:
      options.longitudeVolta !== undefined
        ? normalizarCoord(options.longitudeVolta)
        : (anterior?.longitudeVolta ?? null),
  };

  if (existenteIdx >= 0) {
    vinculos[existenteIdx] = novoVinculo;
  } else {
    vinculos.push(novoVinculo);
  }

  const fks = sincronizarFKsLegadas(vinculos);
  await aluno.update({
    vinculosRotas: vinculos,
    ...fks,
  });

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
  const rotaIdStr = String(rotaId);
  const vinculos = extrairVinculosEfetivos(aluno);
  const idx = vinculos.findIndex((v) => String(v.rotaId) === rotaIdStr);

  if (idx < 0) {
    throw new AppError("O aluno informado não está associado a esta rota.", 400);
  }

  const atual = { ...vinculos[idx] };
  if (sentidoAlvo === "IDA" || sentidoAlvo === "AMBOS") {
    atual.ida = false;
    atual.ordemIda = null;
  }
  if (sentidoAlvo === "VOLTA" || sentidoAlvo === "AMBOS") {
    atual.volta = false;
    atual.ordemVolta = null;
  }

  if (!atual.ida && !atual.volta) {
    vinculos.splice(idx, 1);
  } else {
    vinculos[idx] = atual;
  }

  const fks = sincronizarFKsLegadas(vinculos);
  await aluno.update({
    vinculosRotas: vinculos,
    ...fks,
  });

  await rotaService.otimizarRota(rotaId, null, { sentido: "IDA", salvarNoBanco: true });
  await rotaService.otimizarRota(rotaId, null, { sentido: "VOLTA", salvarNoBanco: true });

  return await getAlunoById(aluno.id);
};

const getAlunosByRota = async (rotaId) => {
  const rota = await models.Rota.findByPk(rotaId);
  if (!rota) {
    throw new AppError("Rota não encontrada.", 404);
  }

  const todos = await models.Aluno.findAll({
    include: getAlunoIncludes(),
  });
  const rotaIdStr = String(rotaId);

  return todos.filter((aluno) =>
    extrairVinculosEfetivos(aluno).some((v) => String(v.rotaId) === rotaIdStr),
  );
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
