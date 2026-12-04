import { Op } from "sequelize";
import models from "../models/index.js";
import { AppError } from "../utils/index.js";

const getRotaIncludes = () => [
  { model: models.Motorista, as: "motorista" },
  ...(models.Aluno
    ? [
        { model: models.Aluno, as: "alunosIda" },
        { model: models.Aluno, as: "alunosVolta" },
      ]
    : []),
];

// Fórmula de Haversine para calcular distância em km entre duas coordenadas
// Aplica fator de tortuosidade viária urbana (1.3x) para estimativa realista de rua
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

// Estima tempo em minutos considerando velocidade urbana média (22 km/h) + tempo de parada
const calcularTempoTrechoMin = (distanciaKm, incluirParada = true) => {
  const VELOCIDADE_MEDIA_KMH = 22;
  const TEMPO_EMBARQUE_MIN = incluirParada ? 2 : 0;
  const minutosDeslocamento = (distanciaKm / VELOCIDADE_MEDIA_KMH) * 60;
  return Math.max(1, Math.round(minutosDeslocamento + TEMPO_EMBARQUE_MIN));
};

const extrairDiaSemana = (dataISO) => {
  const partes = String(dataISO || "").slice(0, 10).split("-").map(Number);
  if (partes.length !== 3 || partes.some((n) => Number.isNaN(n))) {
    return new Date().getDay();
  }
  const [ano, mes, dia] = partes;
  return new Date(ano, mes - 1, dia).getDay(); // 0=Dom, 1=Seg ... 6=Sab
};

// Resolve o endereço e GPS do aluno para a data e o sentido (IDA ou VOLTA),
// priorizando: 1º) urgência pontual na data exata (alteracoesPontuais),
// 2º) exceção semanal por dia da semana (agendaEnderecos),
// 3º) endereço padrão de IDA ou VOLTA
export const resolverEnderecoAlunoNoDia = (aluno, dataReferencia, sentido = "IDA") => {
  const ehVolta = String(sentido || "IDA").toUpperCase() === "VOLTA";
  const sentidoAlvo = ehVolta ? "VOLTA" : "IDA";
  const dataAlvo = String(dataReferencia || "").slice(0, 10);
  const diaSemana = extrairDiaSemana(dataAlvo);

  const pontuais = Array.isArray(aluno.alteracoesPontuais)
    ? aluno.alteracoesPontuais
    : [];
  if (pontuais.length > 0 && dataAlvo) {
    const doDiaExato = pontuais.filter(
      (p) => p && p.endereco && String(p.data || "").slice(0, 10) === dataAlvo,
    );
    const pontualMatch =
      doDiaExato.find(
        (p) => String(p.sentido || "AMBOS").toUpperCase() === sentidoAlvo,
      ) ||
      doDiaExato.find(
        (p) => String(p.sentido || "AMBOS").toUpperCase() === "AMBOS",
      );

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
        diaSemana,
      };
    }
  }

  const agenda = Array.isArray(aluno.agendaEnderecos) ? aluno.agendaEnderecos : [];
  if (agenda.length > 0) {
    const candidatosDia = agenda.filter((regra) => {
      if (!regra || !regra.endereco) return false;
      const dias = Array.isArray(regra.diasSemana)
        ? regra.diasSemana.map(Number)
        : regra.diaSemana !== undefined
          ? [Number(regra.diaSemana)]
          : [];
      return dias.includes(diaSemana);
    });

    const regraExata =
      candidatosDia.find(
        (r) => String(r.sentido || "AMBOS").toUpperCase() === sentidoAlvo,
      ) ||
      candidatosDia.find(
        (r) => String(r.sentido || "AMBOS").toUpperCase() === "AMBOS",
      );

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
        diaSemana,
      };
    }
  }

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
    diaSemana,
  };
};

const getAllRotas = async (motoristaId) => {
  const where = motoristaId ? { motoristaId } : {};
  return await models.Rota.findAll({
    where,
    include: getRotaIncludes(),
  });
};

const getRotaById = async (id, motoristaId) => {
  const rota = await models.Rota.findByPk(id, {
    include: getRotaIncludes(),
  });

  if (!rota) {
    return null;
  }

  if (motoristaId && rota.motoristaId !== motoristaId) {
    throw new AppError("Acesso não autorizado a uma rota de outro motorista.", 403);
  }

  return rota;
};

const createRota = async (
  motoristaId,
  {
    nome,
    turno = "MANHA",
    pontoInicialLat,
    pontoInicialLng,
    pontoFinalLat,
    pontoFinalLng,
    distanciaTotalKm,
    tempoEstimadoMin,
  },
) => {
  const rota = await models.Rota.create({
    motoristaId,
    nome,
    turno,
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
  const rota = await getRotaById(id, motoristaId);
  if (!rota) {
    return null;
  }

  const updateData = {};
  if (data.nome !== undefined) updateData.nome = data.nome;
  if (data.turno !== undefined) updateData.turno = data.turno;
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
  const rota = await getRotaById(id, motoristaId);
  if (!rota) {
    return false;
  }

  await rota.destroy();
  return true;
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
  const fkField = ehVolta ? "rotaVoltaId" : "rotaIdaId";
  let vagasOcupadas = 0;

  if (models.Aluno) {
    const whereClause = { [fkField]: rota.id };
    if (ignoreAlunoId) {
      whereClause.id = { [Op.ne]: ignoreAlunoId };
    }
    vagasOcupadas = await models.Aluno.count({ where: whereClause });
  }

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

// Calcula a Rota Inteligente separando Turno (MANHA | TARDE) e Sentido (IDA | VOLTA)
const otimizarRota = async (
  id,
  motoristaId,
  { data, sentido = "IDA", salvarNoBanco = true } = {},
) => {
  const rota = await getRotaById(id, motoristaId);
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
  const fkField = ehVolta ? "rotaVoltaId" : "rotaIdaId";
  const ordemField = ehVolta ? "ordemNaRotaVolta" : "ordemNaRotaIda";
  const tipoParada = ehVolta ? "DESEMBARQUE" : "EMBARQUE";

  const alunosVinculadosRaw = await models.Aluno.findAll({
    where: { [fkField]: rota.id },
  });

  // Garante compatibilidade com a modalidade contratada pelo aluno
  const alunosDaRota = alunosVinculadosRaw.filter((a) =>
    ehVolta ? a.modalidade !== "APENAS_IDA" : a.modalidade !== "APENAS_VOLTA",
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

  // Extrai coordenadas resolvendo primeiro a agenda por dia da semana e depois o endereço de IDA/VOLTA
  const comCoordenadas = [];
  const semCoordenadas = [];

  for (const aluno of alunosAtivos) {
    const resolvido = resolverEnderecoAlunoNoDia(
      aluno,
      dataReferencia,
      sentidoEfetivo,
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
      });
    }
  }

  // Na IDA: sai do pontoInicial (garagem/bairro) e termina no pontoFinal (escola).
  // Na VOLTA: sai do pontoFinal (escola) e termina no pontoInicial (garagem/bairro).
  const partidaRotaLat = ehVolta
    ? (rota.pontoFinalLat ?? rota.pontoInicialLat)
    : (rota.pontoInicialLat ?? rota.pontoFinalLat);
  const partidaRotaLng = ehVolta
    ? (rota.pontoFinalLng ?? rota.pontoInicialLng)
    : (rota.pontoInicialLng ?? rota.pontoFinalLng);

  const destinoRotaLat = ehVolta ? rota.pontoInicialLat : rota.pontoFinalLat;
  const destinoRotaLng = ehVolta ? rota.pontoInicialLng : rota.pontoFinalLng;

  let atualLat =
    partidaRotaLat !== null && partidaRotaLat !== undefined
      ? Number(partidaRotaLat)
      : (comCoordenadas[0]?.lat ?? -8.1189);
  let atualLng =
    partidaRotaLng !== null && partidaRotaLng !== undefined
      ? Number(partidaRotaLng)
      : (comCoordenadas[0]?.lng ?? -34.8988);

  // Algoritmo do Vizinho Mais Próximo (Nearest Neighbor)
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

  // Adiciona ao final alunos que não tinham latitude/longitude cadastrada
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

  // Soma trecho até o destino final (Escola na IDA; Ponto base na VOLTA)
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

  // Persiste a nova ordem de embarque/desembarque (e métricas na IDA como referência principal)
  if (salvarNoBanco) {
    for (const parada of paradas) {
      await models.Aluno.update(
        { [ordemField]: parada.ordem },
        { where: { id: parada.alunoId } },
      );
    }

    if (paradas.length > 0 && !ehVolta) {
      await rota.update({
        distanciaTotalKm,
        tempoEstimadoMin,
      });
    }
  }

  // Monta array de waypoints prontos para renderização no mapa no Front-end
  const waypoints = [];
  if (partidaRotaLat !== null && partidaRotaLat !== undefined && partidaRotaLng !== null && partidaRotaLng !== undefined) {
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
        latitude: p.latitude,
        longitude: p.longitude,
      });
    }
  }

  if (destinoRotaLat !== null && destinoRotaLat !== undefined && destinoRotaLng !== null && destinoRotaLng !== undefined) {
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
};
