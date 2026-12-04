import { Op } from "sequelize";
import models from "../models/index.js";
import { AppError } from "../utils/index.js";

export const DIAS_PADRAO_ROTA = [1, 2, 3, 4, 5]; // Seg a Sex

export const normalizarDiasSemanaRota = (dias, fallbackPadrao = true) => {
  if (!Array.isArray(dias)) {
    return fallbackPadrao ? [...DIAS_PADRAO_ROTA] : [];
  }
  const limpos = [
    ...new Set(
      dias
        .map((d) => Number(d))
        .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6),
    ),
  ].sort((a, b) => a - b);

  if (limpos.length === 0) {
    return fallbackPadrao ? [...DIAS_PADRAO_ROTA] : [];
  }
  return limpos;
};

const getRotaIncludes = () => [
  { model: models.Motorista, as: "motorista" },
  ...(models.Aluno
    ? [
        { model: models.Aluno, as: "alunosIda" },
        { model: models.Aluno, as: "alunosVolta" },
      ]
    : []),
];

// Combina vinculosRotas (múltiplas rotas, sentidos livres por rota e dias específicos opcionais)
// + colunas legadas rotaIdaId/rotaVoltaId
export const extrairVinculosEfetivos = (aluno) => {
  const mapa = new Map();
  const lista = Array.isArray(aluno?.vinculosRotas) ? aluno.vinculosRotas : [];

  for (const v of lista) {
    if (!v || !v.rotaId) continue;
    const diasCustom =
      Array.isArray(v.diasSemana) && v.diasSemana.length > 0
        ? normalizarDiasSemanaRota(v.diasSemana, false)
        : null;

    mapa.set(String(v.rotaId), {
      rotaId: String(v.rotaId),
      ida: Boolean(v.ida),
      volta: Boolean(v.volta),
      diasSemana: diasCustom && diasCustom.length > 0 ? diasCustom : null,
      ordemIda: v.ordemIda ?? null,
      ordemVolta: v.ordemVolta ?? null,
      enderecoIda: v.enderecoIda || null,
      latitudeIda: v.latitudeIda ?? null,
      longitudeIda: v.longitudeIda ?? null,
      enderecoVolta: v.enderecoVolta || null,
      latitudeVolta: v.latitudeVolta ?? null,
      longitudeVolta: v.longitudeVolta ?? null,
    });
  }

  // Fallback apenas para registros legados que ainda não possuem entrada daquela rota em vinculosRotas
  if (aluno?.rotaIdaId && !mapa.has(String(aluno.rotaIdaId))) {
    const k = String(aluno.rotaIdaId);
    mapa.set(k, {
      rotaId: k,
      ida: true,
      volta: String(aluno.rotaVoltaId || "") === k,
      diasSemana: null,
      ordemIda: aluno.ordemNaRotaIda ?? null,
      ordemVolta:
        String(aluno.rotaVoltaId || "") === k
          ? (aluno.ordemNaRotaVolta ?? null)
          : null,
      enderecoIda: null,
      latitudeIda: null,
      longitudeIda: null,
      enderecoVolta: null,
      latitudeVolta: null,
      longitudeVolta: null,
    });
  }

  if (aluno?.rotaVoltaId && !mapa.has(String(aluno.rotaVoltaId))) {
    const k = String(aluno.rotaVoltaId);
    mapa.set(k, {
      rotaId: k,
      ida: false,
      volta: true,
      diasSemana: null,
      ordemIda: null,
      ordemVolta: aluno.ordemNaRotaVolta ?? null,
      enderecoIda: null,
      latitudeIda: null,
      longitudeIda: null,
      enderecoVolta: null,
      latitudeVolta: null,
      longitudeVolta: null,
    });
  }

  return Array.from(mapa.values()).filter((v) => v.ida || v.volta);
};

export const extrairDiaSemana = (dataISO) => {
  const partes = String(dataISO || "").slice(0, 10).split("-").map(Number);
  if (partes.length !== 3 || partes.some((n) => Number.isNaN(n))) {
    return new Date().getDay();
  }
  const [ano, mes, dia] = partes;
  return new Date(ano, mes - 1, dia).getDay();
};

// Calcula exatamente quais turnos e sentidos o aluno tem viagem programada em determinada data (YYYY-MM-DD)
export const obterViagensProgramadasNaData = (aluno, rotasLista = [], dataISO) => {
  const diaSemana = extrairDiaSemana(dataISO);
  const vinculos = extrairVinculosEfetivos(aluno);
  const mapaRotas = new Map(
    (Array.isArray(rotasLista) ? rotasLista : []).map((r) => [String(r.id), r]),
  );

  const sentidosPorTurno = {
    MANHA: { ida: false, volta: false },
    TARDE: { ida: false, volta: false },
    AMBOS: { ida: false, volta: false },
  };
  const diasComAulaSet = new Set();

  for (const v of vinculos) {
    const rota = mapaRotas.get(String(v.rotaId));
    if (!rota) continue;
    const diasRota = normalizarDiasSemanaRota(rota.diasSemana, true);
    const diasEfetivos =
      Array.isArray(v.diasSemana) && v.diasSemana.length > 0
        ? v.diasSemana.filter((d) => diasRota.includes(Number(d)))
        : diasRota;

    for (const d of diasEfetivos) {
      diasComAulaSet.add(Number(d));
    }

    if (!diasEfetivos.includes(diaSemana)) continue;

    const turnoKey = rota.turno === "TARDE" ? "TARDE" : "MANHA";
    if (v.ida) {
      sentidosPorTurno[turnoKey].ida = true;
      sentidosPorTurno.AMBOS.ida = true;
    }
    if (v.volta) {
      sentidosPorTurno[turnoKey].volta = true;
      sentidosPorTurno.AMBOS.volta = true;
    }
  }

  const turnosDisponiveis = [];
  if (sentidosPorTurno.MANHA.ida || sentidosPorTurno.MANHA.volta) {
    turnosDisponiveis.push("MANHA");
  }
  if (sentidosPorTurno.TARDE.ida || sentidosPorTurno.TARDE.volta) {
    turnosDisponiveis.push("TARDE");
  }

  return {
    diaSemana,
    temAlgumaViagem: turnosDisponiveis.length > 0,
    turnosDisponiveis,
    sentidosPorTurno,
    diasComAulaSemana: Array.from(diasComAulaSet).sort((a, b) => a - b),
  };
};

// Fórmula de Haversine para calcular distância em km entre duas coordenadas
const calcularDistanciaKm = (lat1, lng1, lat2, lng2) => {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;

  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const distanciaLinhaReta = R * c;

  return Number((distanciaLinhaReta * 1.3).toFixed(2));
};

const calcularTempoTrechoMin = (distanciaKm, incluirParada = true) => {
  const VELOCIDADE_MEDIA_KMH = 22;
  const TEMPO_EMBARQUE_MIN = incluirParada ? 2 : 0;
  const minutosDeslocamento = (distanciaKm / VELOCIDADE_MEDIA_KMH) * 60;
  return Math.max(1, Math.round(minutosDeslocamento + TEMPO_EMBARQUE_MIN));
};

/**
 * Resolve endereço e GPS do aluno para (data, sentido, rotaContexto) em 4 níveis de prioridade:
 * 1º) Urgência pontual avisada pelo responsável para aquela data/turno/sentido (alteracoesPontuais)
 * 2º) Agenda semanal por dia da semana + turno/sentido (agendaEnderecos)
 * 3º) Endereço específico vinculado àquela rota em vinculosRotas (ex.: Tarde -> Curso Y)
 * 4º) Endereço padrão do aluno (enderecoEmbarque / enderecoDesembarque)
 */
export const resolverEnderecoAlunoNoDia = (
  aluno,
  dataReferencia,
  sentido = "IDA",
  rotaContexto = null,
) => {
  const ehVolta = String(sentido || "IDA").toUpperCase() === "VOLTA";
  const sentidoAlvo = ehVolta ? "VOLTA" : "IDA";
  const turnoAlvo = rotaContexto?.turno
    ? String(rotaContexto.turno).toUpperCase()
    : null;
  const rotaIdAlvo = rotaContexto?.id ? String(rotaContexto.id) : null;
  const dataAlvo = String(dataReferencia || "").slice(0, 10);
  const diaSemana = extrairDiaSemana(dataAlvo);

  // 1º) Urgência pontual na data exata
  const pontuais = Array.isArray(aluno.alteracoesPontuais)
    ? aluno.alteracoesPontuais
    : [];
  if (pontuais.length > 0 && dataAlvo) {
    const doDiaExato = pontuais.filter((p) => {
      if (!p || !p.endereco || String(p.data || "").slice(0, 10) !== dataAlvo) {
        return false;
      }
      const pt = String(p.turno || "AMBOS").toUpperCase();
      if (turnoAlvo && pt !== "AMBOS" && pt !== "TODOS" && pt !== turnoAlvo) {
        return false;
      }
      const ps = String(p.sentido || "AMBOS").toUpperCase();
      return ps === sentidoAlvo || ps === "AMBOS";
    });

    const pontualMatch =
      doDiaExato.find(
        (p) =>
          String(p.turno || "AMBOS").toUpperCase() === turnoAlvo &&
          String(p.sentido || "AMBOS").toUpperCase() === sentidoAlvo,
      ) ||
      doDiaExato.find(
        (p) => String(p.sentido || "AMBOS").toUpperCase() === sentidoAlvo,
      ) ||
      doDiaExato[0];

    if (pontualMatch) {
      return {
        endereco: pontualMatch.endereco,
        lat:
          pontualMatch.latitude !== null && pontualMatch.latitude !== undefined
            ? Number(pontualMatch.latitude)
            : null,
        lng:
          pontualMatch.longitude !== null && pontualMatch.longitude !== undefined
            ? Number(pontualMatch.longitude)
            : null,
        apelido: pontualMatch.apelido || "Urgência avisada pelo responsável",
        isEnderecoEspecialDia: true,
        isUrgenciaResponsavel: true,
        isEnderecoDaRota: false,
        diaSemana,
      };
    }
  }

  // 2º) Agenda semanal por dia da semana (prioriza turno específico + sentido específico)
  const agenda = Array.isArray(aluno.agendaEnderecos) ? aluno.agendaEnderecos : [];
  if (agenda.length > 0) {
    const candidatosDia = agenda.filter((regra) => {
      if (!regra || !regra.endereco) return false;
      const dias = Array.isArray(regra.diasSemana)
        ? regra.diasSemana.map(Number)
        : regra.diaSemana !== undefined
          ? [Number(regra.diaSemana)]
          : [];
      if (!dias.includes(diaSemana)) return false;

      const rTurno = String(regra.turno || "TODOS").toUpperCase();
      if (turnoAlvo && rTurno !== "TODOS" && rTurno !== "AMBOS" && rTurno !== turnoAlvo) {
        return false;
      }
      const rSentido = String(regra.sentido || "AMBOS").toUpperCase();
      return rSentido === sentidoAlvo || rSentido === "AMBOS";
    });

    const pontuacaoRegra = (r) => {
      let score = 0;
      const rTurno = String(r.turno || "TODOS").toUpperCase();
      const rSentido = String(r.sentido || "AMBOS").toUpperCase();
      if (turnoAlvo && rTurno === turnoAlvo) score += 4;
      if (rSentido === sentidoAlvo) score += 2;
      return score;
    };

    const regraExata =
      candidatosDia.sort((a, b) => pontuacaoRegra(b) - pontuacaoRegra(a))[0] ||
      null;

    if (regraExata) {
      return {
        endereco: regraExata.endereco,
        lat:
          regraExata.latitude !== null && regraExata.latitude !== undefined
            ? Number(regraExata.latitude)
            : null,
        lng:
          regraExata.longitude !== null && regraExata.longitude !== undefined
            ? Number(regraExata.longitude)
            : null,
        apelido: regraExata.apelido || null,
        isEnderecoEspecialDia: true,
        isUrgenciaResponsavel: false,
        isEnderecoDaRota: false,
        diaSemana,
      };
    }
  }

  // 3º) Endereço específico desta rota em vinculosRotas
  if (rotaIdAlvo) {
    const vinculos = extrairVinculosEfetivos(aluno);
    const vRota = vinculos.find((v) => String(v.rotaId) === rotaIdAlvo);
    if (vRota) {
      const endRota = ehVolta ? vRota.enderecoVolta : vRota.enderecoIda;
      const latRota = ehVolta ? vRota.latitudeVolta : vRota.latitudeIda;
      const lngRota = ehVolta ? vRota.longitudeVolta : vRota.longitudeIda;
      if (endRota) {
        return {
          endereco: endRota,
          lat:
            latRota !== null && latRota !== undefined ? Number(latRota) : null,
          lng:
            lngRota !== null && lngRota !== undefined ? Number(lngRota) : null,
          apelido: `Endereço desta rota (${rotaContexto?.nome || (turnoAlvo === "TARDE" ? "Tarde" : "Manhã")})`,
          isEnderecoEspecialDia: true,
          isUrgenciaResponsavel: false,
          isEnderecoDaRota: true,
          diaSemana,
        };
      }
    }
  }

  // 4º) Endereço padrão do aluno
  const latPadrao = ehVolta
    ? (aluno.latitudeDesembarque ?? aluno.latitudeEmbarque)
    : (aluno.latitudeEmbarque ?? aluno.latitudeDesembarque);
  const lngPadrao = ehVolta
    ? (aluno.longitudeDesembarque ?? aluno.longitudeEmbarque)
    : (aluno.longitudeEmbarque ?? aluno.longitudeDesembarque);
  const endPadrao = ehVolta
    ? (aluno.enderecoDesembarque ?? aluno.enderecoEmbarque)
    : (aluno.enderecoEmbarque ?? aluno.enderecoDesembarque);

  return {
    endereco: endPadrao || null,
    lat: latPadrao !== null && latPadrao !== undefined ? Number(latPadrao) : null,
    lng: lngPadrao !== null && lngPadrao !== undefined ? Number(lngPadrao) : null,
    apelido: null,
    isEnderecoEspecialDia: false,
    isUrgenciaResponsavel: false,
    isEnderecoDaRota: false,
    diaSemana,
  };
};

// Enriquece rotas com diasSemana normalizado e alunos vinculados via vinculosRotas
const enriquecerRotasComVinculos = async (rotasInput) => {
  const ehArray = Array.isArray(rotasInput);
  const lista = ehArray ? rotasInput : rotasInput ? [rotasInput] : [];
  if (lista.length === 0) return rotasInput;

  const todosAlunos = models.Aluno ? await models.Aluno.findAll() : [];
  const rotasJson = lista.map((r) =>
    typeof r.toJSON === "function" ? r.toJSON() : { ...r },
  );

  for (const rota of rotasJson) {
    rota.diasSemana = normalizarDiasSemanaRota(rota.diasSemana, true);
    const rotaIdStr = String(rota.id);
    const mapIda = new Map();
    const mapVolta = new Map();

    for (const aluno of todosAlunos) {
      const vinculo = extrairVinculosEfetivos(aluno).find(
        (v) => String(v.rotaId) === rotaIdStr,
      );
      if (!vinculo) continue;
      const alunoJson =
        typeof aluno.toJSON === "function" ? aluno.toJSON() : aluno;
      if (vinculo.ida) {
        mapIda.set(String(aluno.id), alunoJson);
      }
      if (vinculo.volta) {
        mapVolta.set(String(aluno.id), alunoJson);
      }
    }

    rota.alunosIda = Array.from(mapIda.values());
    rota.alunosVolta = Array.from(mapVolta.values());
  }

  return ehArray ? rotasJson : rotasJson[0];
};

const getAllRotas = async (motoristaId) => {
  const where = motoristaId ? { motoristaId } : {};
  const rotas = await models.Rota.findAll({
    where,
    include: getRotaIncludes(),
  });
  return await enriquecerRotasComVinculos(rotas);
};

const getRotaById = async (id, motoristaId, { raw = false } = {}) => {
  const rota = await models.Rota.findByPk(id, {
    include: getRotaIncludes(),
  });

  if (!rota) {
    return null;
  }

  if (motoristaId && rota.motoristaId !== motoristaId) {
    throw new AppError("Acesso não autorizado a uma rota de outro motorista.", 403);
  }

  if (raw) return rota;
  return await enriquecerRotasComVinculos(rota);
};

const createRota = async (
  motoristaId,
  {
    nome,
    turno = "MANHA",
    diasSemana,
    pontoInicialLat,
    pontoInicialLng,
    pontoFinalLat,
    pontoFinalLng,
    distanciaTotalKm,
    tempoEstimadoMin,
  },
) => {
  const diasFinal = normalizarDiasSemanaRota(diasSemana, true);

  const rota = await models.Rota.create({
    motoristaId,
    nome,
    turno,
    diasSemana: diasFinal,
    pontoInicialLat: pontoInicialLat !== undefined ? pontoInicialLat : null,
    pontoInicialLng: pontoInicialLng !== undefined ? pontoInicialLng : null,
    pontoFinalLat: pontoFinalLat !== undefined ? pontoFinalLat : null,
    pontoFinalLng: pontoFinalLng !== undefined ? pontoFinalLng : null,
    distanciaTotalKm: distanciaTotalKm !== undefined ? distanciaTotalKm : null,
    tempoEstimadoMin: tempoEstimadoMin !== undefined ? tempoEstimadoMin : null,
  });

  return await getRotaById(rota.id, motoristaId);
};

const updateRota = async (id, motoristaId, data) => {
  const rota = await getRotaById(id, motoristaId, { raw: true });
  if (!rota) {
    return null;
  }

  const updateData = {};
  if (data.nome !== undefined) updateData.nome = data.nome;
  if (data.turno !== undefined) updateData.turno = data.turno;
  if (data.diasSemana !== undefined) {
    const diasLimpos = normalizarDiasSemanaRota(data.diasSemana, false);
    if (diasLimpos.length === 0) {
      throw new AppError("Selecione pelo menos um dia da semana para a rota.", 400);
    }
    updateData.diasSemana = diasLimpos;
  }
  if (data.pontoInicialLat !== undefined) updateData.pontoInicialLat = data.pontoInicialLat;
  if (data.pontoInicialLng !== undefined) updateData.pontoInicialLng = data.pontoInicialLng;
  if (data.pontoFinalLat !== undefined) updateData.pontoFinalLat = data.pontoFinalLat;
  if (data.pontoFinalLng !== undefined) updateData.pontoFinalLng = data.pontoFinalLng;
  if (data.distanciaTotalKm !== undefined) updateData.distanciaTotalKm = data.distanciaTotalKm;
  if (data.tempoEstimadoMin !== undefined) updateData.tempoEstimadoMin = data.tempoEstimadoMin;

  if (Object.keys(updateData).length > 0) {
    await rota.update(updateData);
  }

  return await getRotaById(id, motoristaId);
};

const deleteRota = async (id, motoristaId) => {
  const rota = await getRotaById(id, motoristaId, { raw: true });
  if (!rota) {
    return false;
  }

  if (models.Aluno) {
    const alunos = await models.Aluno.findAll();
    for (const a of alunos) {
      if (
        Array.isArray(a.vinculosRotas) &&
        a.vinculosRotas.some((v) => String(v?.rotaId) === String(id))
      ) {
        const filtrados = a.vinculosRotas.filter(
          (v) => String(v?.rotaId) !== String(id),
        );
        await a.update({ vinculosRotas: filtrados });
      }
    }
  }

  await rota.destroy();
  return true;
};

export const listarAlunosDaRotaPorSentido = async (
  rotaId,
  sentido = "IDA",
  { diaSemana = null } = {},
) => {
  if (!models.Aluno) return [];
  const ehVolta = String(sentido || "IDA").toUpperCase() === "VOLTA";
  const todos = await models.Aluno.findAll();
  const rotaIdStr = String(rotaId);

  return todos.filter((aluno) => {
    const vinculo = extrairVinculosEfetivos(aluno).find(
      (v) => String(v.rotaId) === rotaIdStr,
    );
    if (!vinculo) return false;
    const vaiNoSentido = ehVolta ? vinculo.volta : vinculo.ida;
    if (!vaiNoSentido) return false;

    if (
      diaSemana !== null &&
      diaSemana !== undefined &&
      Array.isArray(vinculo.diasSemana) &&
      vinculo.diasSemana.length > 0
    ) {
      return vinculo.diasSemana.map(Number).includes(Number(diaSemana));
    }
    return true;
  });
};

const validarCapacidadeRota = async (rotaId, sentido = "IDA", ignoreAlunoId = null) => {
  const rota = await models.Rota.findByPk(rotaId, {
    include: [{ model: models.Motorista, as: "motorista" }],
  });

  if (!rota) {
    throw new AppError("Rota não encontrada.", 404);
  }

  const capacidadeMaxima = rota.motorista?.capacidadeVan ?? 15;
  const ehVolta = String(sentido || "IDA").toUpperCase() === "VOLTA";
  const alunosNoSentido = await listarAlunosDaRotaPorSentido(rota.id, sentido);
  const vagasOcupadas = ignoreAlunoId
    ? alunosNoSentido.filter((a) => String(a.id) !== String(ignoreAlunoId)).length
    : alunosNoSentido.length;

  if (vagasOcupadas >= capacidadeMaxima) {
    throw new AppError(
      `Capacidade máxima da van para esta rota (${ehVolta ? "Volta" : "Ida"}) foi atingida.`,
      409,
    );
  }

  return {
    rota,
    capacidadeMaxima,
    vagasOcupadas,
    vagasDisponiveis: capacidadeMaxima - vagasOcupadas,
  };
};

// Calcula a Rota Inteligente respeitando diasSemana da rota, diasSemana do vínculo, sentido e endereços
const otimizarRota = async (
  id,
  motoristaId,
  { data, sentido = "IDA", salvarNoBanco = true } = {},
) => {
  const rota = await getRotaById(id, motoristaId, { raw: true });
  if (!rota) {
    throw new AppError("Rota não encontrada.", 404);
  }

  const dataReferencia =
    data ||
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Recife",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());

  const sentidoEfetivo =
    String(sentido || "IDA").toUpperCase() === "VOLTA" ? "VOLTA" : "IDA";
  const ehVolta = sentidoEfetivo === "VOLTA";
  const ordemField = ehVolta ? "ordemNaRotaVolta" : "ordemNaRotaIda";
  const tipoParada = ehVolta ? "DESEMBARQUE" : "EMBARQUE";

  const diasOperacaoRota = normalizarDiasSemanaRota(rota.diasSemana, true);
  const diaSemanaData = extrairDiaSemana(dataReferencia);
  const rotaAtivaNoDia = diasOperacaoRota.includes(diaSemanaData);

  const todosVinculadosNoSentido = await listarAlunosDaRotaPorSentido(
    rota.id,
    sentidoEfetivo,
  );

  const partidaRotaLat = ehVolta
    ? (rota.pontoFinalLat ?? rota.pontoInicialLat)
    : (rota.pontoInicialLat ?? rota.pontoFinalLat);
  const partidaRotaLng = ehVolta
    ? (rota.pontoFinalLng ?? rota.pontoInicialLng)
    : (rota.pontoInicialLng ?? rota.pontoFinalLng);
  const destinoRotaLat = ehVolta ? rota.pontoInicialLat : rota.pontoFinalLat;
  const destinoRotaLng = ehVolta ? rota.pontoInicialLng : rota.pontoFinalLng;

  // Se a rota não opera neste dia da semana (ex.: rota de Ter/Qui consultada numa Segunda ou Fim de Semana)
  if (!rotaAtivaNoDia) {
    return {
      rotaId: rota.id,
      nome: rota.nome,
      turno: rota.turno,
      sentido: sentidoEfetivo,
      diasSemana: diasOperacaoRota,
      rotaAtivaNoDia: false,
      dataReferencia,
      resumo: {
        totalAlunosVinculados: todosVinculadosNoSentido.length,
        alunosAtivosHoje: 0,
        alunosAusentesHoje: 0,
        distanciaTotalKm: 0,
        tempoEstimadoMin: 0,
      },
      pontoInicial: {
        latitude: partidaRotaLat ?? null,
        longitude: partidaRotaLng ?? null,
      },
      paradas: [],
      pontoFinal: {
        latitude: destinoRotaLat ?? null,
        longitude: destinoRotaLng ?? null,
      },
      alunosCanceladosNoDia: [],
      waypoints: [],
    };
  }

  // Filtra alunos que têm aula neste dia da semana específico nesta rota
  const alunosDaRota = await listarAlunosDaRotaPorSentido(
    rota.id,
    sentidoEfetivo,
    { diaSemana: diaSemanaData },
  );

  // Verifica quais alunos cancelaram a viagem nesta data, turno e sentido
  const alunoIds = alunosDaRota.map((a) => a.id);
  const cancelamentosHoje =
    alunoIds.length > 0 && models.ViagemDiaria
      ? await models.ViagemDiaria.findAll({
          where: {
            alunoId: { [Op.in]: alunoIds },
            data: dataReferencia,
            turnoCancelado: { [Op.in]: [rota.turno, "AMBOS"] },
          },
        })
      : [];

  const mapaCancelamentos = new Map();
  for (const c of cancelamentosHoje) {
    const sentidoCanc = String(c.sentidoCancelado || "AMBOS").toUpperCase();
    if (sentidoCanc === sentidoEfetivo || sentidoCanc === "AMBOS") {
      mapaCancelamentos.set(c.alunoId, c);
    }
  }

  const alunosAtivos = [];
  const alunosCanceladosNoDia = [];

  for (const aluno of alunosDaRota) {
    if (mapaCancelamentos.has(aluno.id)) {
      const cancelamento = mapaCancelamentos.get(aluno.id);
      alunosCanceladosNoDia.push({
        alunoId: aluno.id,
        alunoNome: aluno.nome,
        turnoCancelado: cancelamento.turnoCancelado,
        sentidoCancelado: cancelamento.sentidoCancelado || "AMBOS",
        motivoCancelamento: cancelamento.motivoCancelamento,
      });
    } else {
      alunosAtivos.push(aluno);
    }
  }

  const comCoordenadas = [];
  const semCoordenadas = [];

  for (const aluno of alunosAtivos) {
    const resolvido = resolverEnderecoAlunoNoDia(
      aluno,
      dataReferencia,
      sentidoEfetivo,
      rota,
    );

    if (
      resolvido.lat !== null &&
      !Number.isNaN(resolvido.lat) &&
      resolvido.lng !== null &&
      !Number.isNaN(resolvido.lng)
    ) {
      comCoordenadas.push({
        aluno,
        lat: resolvido.lat,
        lng: resolvido.lng,
        endereco: resolvido.endereco,
        apelidoEndereco: resolvido.apelido,
        isEnderecoEspecialDia: resolvido.isEnderecoEspecialDia,
        isUrgenciaResponsavel: Boolean(resolvido.isUrgenciaResponsavel),
        isEnderecoDaRota: Boolean(resolvido.isEnderecoDaRota),
      });
    } else {
      semCoordenadas.push({
        aluno,
        lat: null,
        lng: null,
        endereco: resolvido.endereco,
        apelidoEndereco: resolvido.apelido,
        isEnderecoEspecialDia: resolvido.isEnderecoEspecialDia,
        isUrgenciaResponsavel: Boolean(resolvido.isUrgenciaResponsavel),
        isEnderecoDaRota: Boolean(resolvido.isEnderecoDaRota),
      });
    }
  }

  let atualLat =
    partidaRotaLat !== null && partidaRotaLat !== undefined
      ? Number(partidaRotaLat)
      : (comCoordenadas[0]?.lat ?? -8.1189);
  let atualLng =
    partidaRotaLng !== null && partidaRotaLng !== undefined
      ? Number(partidaRotaLng)
      : (comCoordenadas[0]?.lng ?? -34.8988);

  const naoVisitados = [...comCoordenadas];
  const paradas = [];
  let distanciaTotalKm = 0;
  let tempoEstimadoMin = 0;
  let ordemAtual = 1;

  while (naoVisitados.length > 0) {
    let indiceMaisProximo = 0;
    let menorDistancia = Infinity;

    for (let i = 0; i < naoVisitados.length; i++) {
      const candidato = naoVisitados[i];
      const dist = calcularDistanciaKm(
        atualLat,
        atualLng,
        candidato.lat,
        candidato.lng,
      );
      if (dist < menorDistancia) {
        menorDistancia = dist;
        indiceMaisProximo = i;
      }
    }

    const escolhido = naoVisitados.splice(indiceMaisProximo, 1)[0];
    const tempoTrecho = calcularTempoTrechoMin(menorDistancia, true);

    distanciaTotalKm += menorDistancia;
    tempoEstimadoMin += tempoTrecho;

    paradas.push({
      ordem: ordemAtual++,
      alunoId: escolhido.aluno.id,
      alunoNome: escolhido.aluno.nome,
      escola: escolhido.aluno.escola,
      modalidade: escolhido.aluno.modalidade,
      tipoParada,
      sentido: sentidoEfetivo,
      endereco: escolhido.endereco,
      apelidoEndereco: escolhido.apelidoEndereco,
      isEnderecoEspecialDia: escolhido.isEnderecoEspecialDia,
      isUrgenciaResponsavel: escolhido.isUrgenciaResponsavel,
      isEnderecoDaRota: escolhido.isEnderecoDaRota,
      latitude: escolhido.lat,
      longitude: escolhido.lng,
      contatoEntrega: {
        nome: escolhido.aluno.nomeContatoEntrega,
        telefone: escolhido.aluno.telefoneContatoEntrega,
      },
      distanciaTrechoKm: menorDistancia,
      tempoTrechoMin: tempoTrecho,
    });

    atualLat = escolhido.lat;
    atualLng = escolhido.lng;
  }

  for (const item of semCoordenadas) {
    paradas.push({
      ordem: ordemAtual++,
      alunoId: item.aluno.id,
      alunoNome: item.aluno.nome,
      escola: item.aluno.escola,
      modalidade: item.aluno.modalidade,
      tipoParada,
      sentido: sentidoEfetivo,
      endereco: item.endereco,
      apelidoEndereco: item.apelidoEndereco,
      isEnderecoEspecialDia: item.isEnderecoEspecialDia,
      isUrgenciaResponsavel: item.isUrgenciaResponsavel,
      isEnderecoDaRota: item.isEnderecoDaRota,
      latitude: null,
      longitude: null,
      contatoEntrega: {
        nome: item.aluno.nomeContatoEntrega,
        telefone: item.aluno.telefoneContatoEntrega,
      },
      distanciaTrechoKm: 0,
      tempoTrechoMin: 2,
    });
    tempoEstimadoMin += 2;
  }

  let trechoFinalKm = 0;
  let trechoFinalMin = 0;
  if (
    paradas.length > 0 &&
    destinoRotaLat !== null &&
    destinoRotaLat !== undefined &&
    destinoRotaLng !== null &&
    destinoRotaLng !== undefined
  ) {
    trechoFinalKm = calcularDistanciaKm(
      atualLat,
      atualLng,
      Number(destinoRotaLat),
      Number(destinoRotaLng),
    );
    trechoFinalMin = calcularTempoTrechoMin(trechoFinalKm, false);
    distanciaTotalKm += trechoFinalKm;
    tempoEstimadoMin += trechoFinalMin;
  }

  distanciaTotalKm = Number(distanciaTotalKm.toFixed(2));

  if (salvarNoBanco) {
    const mapaAlunos = new Map(alunosDaRota.map((a) => [String(a.id), a]));
    for (const parada of paradas) {
      const alunoObj = mapaAlunos.get(String(parada.alunoId));
      const updatePayload = {};
      if (
        (!ehVolta && String(alunoObj?.rotaIdaId) === String(rota.id)) ||
        (ehVolta && String(alunoObj?.rotaVoltaId) === String(rota.id))
      ) {
        updatePayload[ordemField] = parada.ordem;
      }

      if (alunoObj) {
        const vinculos = extrairVinculosEfetivos(alunoObj);
        let mudou = false;
        const atualizados = vinculos.map((v) => {
          if (String(v.rotaId) === String(rota.id)) {
            mudou = true;
            return {
              ...v,
              ...(ehVolta
                ? { ordemVolta: parada.ordem }
                : { ordemIda: parada.ordem }),
            };
          }
          return v;
        });
        if (mudou) {
          updatePayload.vinculosRotas = atualizados;
        }
      }

      if (Object.keys(updatePayload).length > 0) {
        await models.Aluno.update(updatePayload, {
          where: { id: parada.alunoId },
        });
      }
    }

    if (paradas.length > 0 && !ehVolta) {
      await rota.update({
        distanciaTotalKm,
        tempoEstimadoMin,
      });
    }
  }

  const waypoints = [];
  if (
    partidaRotaLat !== null &&
    partidaRotaLat !== undefined &&
    partidaRotaLng !== null &&
    partidaRotaLng !== undefined
  ) {
    waypoints.push({
      tipo: "INICIO",
      descricao: ehVolta ? "Saída da escola" : "Ponto de partida da rota",
      latitude: Number(partidaRotaLat),
      longitude: Number(partidaRotaLng),
    });
  }

  for (const p of paradas) {
    if (p.latitude !== null && p.longitude !== null) {
      waypoints.push({
        tipo: "PARADA_ALUNO",
        ordem: p.ordem,
        alunoId: p.alunoId,
        alunoNome: p.alunoNome,
        endereco: p.endereco,
        apelidoEndereco: p.apelidoEndereco,
        isEnderecoEspecialDia: p.isEnderecoEspecialDia,
        isUrgenciaResponsavel: p.isUrgenciaResponsavel,
        isEnderecoDaRota: p.isEnderecoDaRota,
        latitude: p.latitude,
        longitude: p.longitude,
      });
    }
  }

  if (
    destinoRotaLat !== null &&
    destinoRotaLat !== undefined &&
    destinoRotaLng !== null &&
    destinoRotaLng !== undefined
  ) {
    waypoints.push({
      tipo: "FIM",
      descricao: ehVolta ? "Fim da rota / Ponto base" : "Chegada na escola",
      latitude: Number(destinoRotaLat),
      longitude: Number(destinoRotaLng),
      distanciaTrechoFinalKm: trechoFinalKm,
      tempoTrechoFinalMin: trechoFinalMin,
    });
  }

  return {
    rotaId: rota.id,
    nome: rota.nome,
    turno: rota.turno,
    sentido: sentidoEfetivo,
    diasSemana: diasOperacaoRota,
    rotaAtivaNoDia: true,
    dataReferencia,
    resumo: {
      totalAlunosVinculados: alunosDaRota.length,
      alunosAtivosHoje: alunosAtivos.length,
      alunosAusentesHoje: alunosCanceladosNoDia.length,
      distanciaTotalKm,
      tempoEstimadoMin,
    },
    pontoInicial: {
      latitude: partidaRotaLat ?? null,
      longitude: partidaRotaLng ?? null,
    },
    paradas,
    pontoFinal: {
      latitude: destinoRotaLat ?? null,
      longitude: destinoRotaLng ?? null,
    },
    alunosCanceladosNoDia,
    waypoints,
  };
};

export default {
  getAllRotas,
  getRotaById,
  createRota,
  updateRota,
  deleteRota,
  validarCapacidadeRota,
  otimizarRota,
  resolverEnderecoAlunoNoDia,
  extrairVinculosEfetivos,
  listarAlunosDaRotaPorSentido,
  normalizarDiasSemanaRota,
  obterViagensProgramadasNaData,
};
