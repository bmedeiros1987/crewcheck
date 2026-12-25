import type { CrewLanguage } from './i18n';
import type { NightLevel } from './nightMonitor';

type Copy = {
  title: string; active: string; unavailable: string; none: string;
  total: string; streaks: string; isolated: string; unplaced: string;
  streakMeter: string; windowMeter: string; of(count: number, limit: number): string;
  level: Record<NightLevel, string>;
  fullTitle: string;
  full(nights: string, next: string, until: string): string;
  fullStandby(nights: string, next: string, until: string): string;
  start: string; report: string;
  rules: string; how(reset: number): string; untimed(count: number): string; source: string;
};

export const NIGHT_MONITOR_TEXT: Record<CrewLanguage, Copy> = {
  pt: {
    title: 'Madrugadas', active: 'Monitorando esta escala', unavailable: 'Não foi possível contar as madrugadas desta escala. Isso não significa que está tudo certo.', none: 'Nenhuma madrugada trabalhada nesta escala.',
    total: 'No total', streaks: 'Em sequência', isolated: 'Isoladas', unplaced: 'Sequência não comprovada',
    streakMeter: 'Maior sequência', windowMeter: 'Maior total em 168 h', of: (a, b) => `${a} de ${b}`,
    level: { ok: 'Dentro do limite', limit: 'No limite', over: 'Acima do limite', extra: 'A terceira parece ser extra no retorno à base, que é permitida. Confira.', pending: 'Faltam horários para concluir' },
    fullTitle: 'Evite a 5ª madrugada',
    full: (nights, next, until) => `Você já tem 4 madrugadas em 168 h: ${nights}. A próxima programação é ${next}. Se ela mudar e alcançar 00:00–06:00 antes de ${until}, será a 5ª. O limite é 4.`,
    fullStandby: (nights, next, until) => `Você já tem 4 madrugadas em 168 h: ${nights}. A próxima programação é ${next}, de sobreaviso ou reserva. Se você for acionado e trabalhar entre 00:00 e 06:00 antes de ${until}, será a 5ª. O limite é 4.`,
    start: 'início', report: 'apresentação',
    rules: 'Como é contado', how: reset => `Madrugada é o trabalho que alcança qualquer parte de 00:00 a 06:00, horário de Brasília. A sequência zera quando há uma programação sem madrugada no meio ou uma noite sem trabalho nesse horário. A lei e o ACT não definem esse ponto; este é o critério do CrewCheck. As 168 h contam da apresentação e zeram com ${reset} h livres de qualquer atividade. Sobreaviso e reserva sem acionamento não contam. A terceira seguida é permitida como tripulante extra a serviço, no voo de retorno à base que encerra a jornada.`,
    untimed: n => `${n} programação(ões) sem horário completo ficaram fora da contagem.`, source: 'Fonte',
  },
  en: {
    title: 'Night duties', active: 'Monitoring this roster', unavailable: 'The night duties in this roster could not be counted. This does not mean everything is fine.', none: 'No night duty worked in this roster.',
    total: 'Total', streaks: 'In a row', isolated: 'Isolated', unplaced: 'Sequence not proven',
    streakMeter: 'Longest streak', windowMeter: 'Highest total in 168 h', of: (a, b) => `${a} of ${b}`,
    level: { ok: 'Within the limit', limit: 'At the limit', over: 'Above the limit', extra: 'The third looks like deadheading back to base, which is allowed. Please check.', pending: 'Times missing to conclude' },
    fullTitle: 'Avoid the 5th night duty',
    full: (nights, next, until) => `You already have 4 night duties in 168 h: ${nights}. Your next assignment is ${next}. If it changes and reaches 00:00–06:00 before ${until}, it will be the 5th. The limit is 4.`,
    fullStandby: (nights, next, until) => `You already have 4 night duties in 168 h: ${nights}. Your next assignment is ${next}, on standby or reserve. If you are called out and work between 00:00 and 06:00 before ${until}, it will be the 5th. The limit is 4.`,
    start: 'start', report: 'report',
    rules: 'How it is counted', how: reset => `A night duty is work that reaches any part of 00:00 to 06:00, Brasília time. A streak resets when there is an assignment without night work in between, or a night with no work in those hours. The law and the ACT do not define this point; this is the CrewCheck criterion. The 168 h count from the report time and reset after ${reset} h free of any activity. Standby and reserve without a call-out do not count. A third in a row is allowed as deadheading crew on the flight back to base that ends the duty.`,
    untimed: n => `${n} assignment(s) without complete times were left out of the count.`, source: 'Source',
  },
  es: {
    title: 'Madrugadas', active: 'Supervisando esta programación', unavailable: 'No fue posible contar las madrugadas de esta programación. Esto no significa que todo esté bien.', none: 'Ninguna madrugada trabajada en esta programación.',
    total: 'En total', streaks: 'En secuencia', isolated: 'Aisladas', unplaced: 'Secuencia no comprobada',
    streakMeter: 'Secuencia más larga', windowMeter: 'Mayor total en 168 h', of: (a, b) => `${a} de ${b}`,
    level: { ok: 'Dentro del límite', limit: 'En el límite', over: 'Por encima del límite', extra: 'La tercera parece ser como extra de regreso a la base, que está permitida. Compruébelo.', pending: 'Faltan horarios para concluir' },
    fullTitle: 'Evite la 5.ª madrugada',
    full: (nights, next, until) => `Ya tiene 4 madrugadas en 168 h: ${nights}. La próxima actividad es ${next}. Si cambia y alcanza 00:00–06:00 antes de ${until}, será la 5.ª. El límite es 4.`,
    fullStandby: (nights, next, until) => `Ya tiene 4 madrugadas en 168 h: ${nights}. La próxima actividad es ${next}, de guardia o reserva. Si lo activan y trabaja entre 00:00 y 06:00 antes de ${until}, será la 5.ª. El límite es 4.`,
    start: 'inicio', report: 'presentación',
    rules: 'Cómo se cuenta', how: reset => `Madrugada es el trabajo que alcanza cualquier parte de 00:00 a 06:00, hora de Brasilia. La secuencia vuelve a cero cuando hay una actividad sin madrugada en medio o una noche sin trabajo en ese horario. La ley y el ACT no definen este punto; es el criterio de CrewCheck. Las 168 h cuentan desde la presentación y vuelven a cero con ${reset} h libres de cualquier actividad. La guardia y la reserva sin activación no cuentan. La tercera seguida se permite como tripulante extra en servicio, en el vuelo de regreso a la base que cierra la jornada.`,
    untimed: n => `${n} actividad(es) sin horario completo quedaron fuera del recuento.`, source: 'Fuente',
  },
  fr: {
    title: 'Services de nuit', active: 'Planning sous surveillance', unavailable: 'Impossible de compter les services de nuit de ce planning. Cela ne signifie pas que tout est en règle.', none: 'Aucun service de nuit travaillé dans ce planning.',
    total: 'Au total', streaks: 'Consécutifs', isolated: 'Isolés', unplaced: 'Série non prouvée',
    streakMeter: 'Plus longue série', windowMeter: 'Total maximal en 168 h', of: (a, b) => `${a} sur ${b}`,
    level: { ok: 'Dans la limite', limit: 'À la limite', over: 'Au-dessus de la limite', extra: 'Le troisième semble être une mise en place de retour à la base, qui est permise. À vérifier.', pending: 'Horaires manquants pour conclure' },
    fullTitle: 'Évitez le 5e service de nuit',
    full: (nights, next, until) => `Vous avez déjà 4 services de nuit en 168 h : ${nights}. La prochaine activité est ${next}. Si elle change et touche 00:00–06:00 avant ${until}, ce sera le 5e. La limite est de 4.`,
    fullStandby: (nights, next, until) => `Vous avez déjà 4 services de nuit en 168 h : ${nights}. La prochaine activité est ${next}, en astreinte ou réserve. Si vous êtes appelé et travaillez entre 00:00 et 06:00 avant ${until}, ce sera le 5e. La limite est de 4.`,
    start: 'début', report: 'présentation',
    rules: 'Mode de calcul', how: reset => `Un service de nuit touche une partie de la plage 00:00–06:00, heure de Brasilia. La série repart de zéro s’il y a une activité hors de nuit entre deux, ou une nuit sans travail sur cette plage. La loi et l’ACT ne définissent pas ce point ; c’est le critère de CrewCheck. Les 168 h partent de la présentation et repartent de zéro après ${reset} h libres de toute activité. L’astreinte et la réserve sans appel ne comptent pas. Un troisième consécutif est permis en mise en place, sur le vol de retour à la base qui termine le service.`,
    untimed: n => `${n} activité(s) sans horaire complet exclue(s) du calcul.`, source: 'Référence',
  },
  it: {
    title: 'Servizi notturni', active: 'Turno sotto controllo', unavailable: 'Impossibile contare i servizi notturni di questo turno. Non significa che sia tutto in regola.', none: 'Nessun servizio notturno svolto in questo turno.',
    total: 'In totale', streaks: 'Consecutivi', isolated: 'Isolati', unplaced: 'Sequenza non comprovata',
    streakMeter: 'Sequenza più lunga', windowMeter: 'Totale massimo in 168 h', of: (a, b) => `${a} su ${b}`,
    level: { ok: 'Entro il limite', limit: 'Al limite', over: 'Oltre il limite', extra: 'Il terzo sembra un trasferimento di rientro alla base, che è ammesso. Da verificare.', pending: 'Mancano orari per concludere' },
    fullTitle: 'Evita il 5° servizio notturno',
    full: (nights, next, until) => `Hai già 4 servizi notturni in 168 h: ${nights}. La prossima attività è ${next}. Se cambia e tocca 00:00–06:00 prima di ${until}, sarà il 5°. Il limite è 4.`,
    fullStandby: (nights, next, until) => `Hai già 4 servizi notturni in 168 h: ${nights}. La prossima attività è ${next}, in reperibilità o riserva. Se vieni attivato e lavori tra 00:00 e 06:00 prima di ${until}, sarà il 5°. Il limite è 4.`,
    start: 'inizio', report: 'presentazione',
    rules: 'Come si conta', how: reset => `È notturno il servizio che tocca una parte della fascia 00:00–06:00, ora di Brasilia. La sequenza si azzera se in mezzo c’è un’attività non notturna o una notte senza lavoro in quella fascia. La legge e l’ACT non definiscono questo punto; è il criterio di CrewCheck. Le 168 h partono dalla presentazione e si azzerano con ${reset} h libere da qualsiasi attività. Reperibilità e riserva senza attivazione non contano. Il terzo consecutivo è ammesso come equipaggio in trasferimento, sul volo di rientro alla base che chiude il servizio.`,
    untimed: n => `${n} attività senza orario completo escluse dal conteggio.`, source: 'Fonte',
  },
  de: {
    title: 'Nachtdienste', active: 'Dieser Dienstplan wird überwacht', unavailable: 'Die Nachtdienste dieses Dienstplans konnten nicht gezählt werden. Das heißt nicht, dass alles in Ordnung ist.', none: 'Kein Nachtdienst in diesem Dienstplan.',
    total: 'Insgesamt', streaks: 'In Folge', isolated: 'Einzeln', unplaced: 'Folge nicht belegt',
    streakMeter: 'Längste Folge', windowMeter: 'Höchste Zahl in 168 Std.', of: (a, b) => `${a} von ${b}`,
    level: { ok: 'Innerhalb der Grenze', limit: 'An der Grenze', over: 'Über der Grenze', extra: 'Der dritte scheint ein Mitflug zurück zur Basis zu sein, der erlaubt ist. Bitte prüfen.', pending: 'Zeiten fehlen für das Ergebnis' },
    fullTitle: 'Den 5. Nachtdienst vermeiden',
    full: (nights, next, until) => `Sie haben bereits 4 Nachtdienste in 168 Std.: ${nights}. Der nächste Einsatz ist ${next}. Ändert er sich und berührt 00:00–06:00 vor ${until}, ist es der 5. Die Grenze liegt bei 4.`,
    fullStandby: (nights, next, until) => `Sie haben bereits 4 Nachtdienste in 168 Std.: ${nights}. Der nächste Einsatz ist ${next}, Bereitschaft oder Reserve. Werden Sie abgerufen und arbeiten zwischen 00:00 und 06:00 vor ${until}, ist es der 5. Die Grenze liegt bei 4.`,
    start: 'Beginn', report: 'Meldezeit',
    rules: 'So wird gezählt', how: reset => `Ein Nachtdienst berührt einen Teil der Zeit von 00:00 bis 06:00, Ortszeit Brasília. Die Folge beginnt neu, wenn dazwischen ein Einsatz ohne Nachtarbeit oder eine Nacht ohne Arbeit in dieser Zeit liegt. Gesetz und ACT regeln diesen Punkt nicht; dies ist das Kriterium von CrewCheck. Die 168 Std. zählen ab der Meldezeit und beginnen nach ${reset} Std. ohne jede Tätigkeit neu. Bereitschaft und Reserve ohne Abruf zählen nicht. Ein dritter in Folge ist als mitfliegende Besatzung auf dem Rückflug zur Basis erlaubt, der den Dienst beendet.`,
    untimed: n => `${n} Einsätze ohne vollständige Zeiten wurden nicht gezählt.`, source: 'Quelle',
  },
};
