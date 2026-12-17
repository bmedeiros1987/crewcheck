import type { CrewCheckPulseMessage } from './pulseTypes';

export const alertSounds = {
  confirmacao: 'Confirmação',
  atualizacao: 'Atualização',
  portao: 'Portão',
  saida: 'Saída',
  atencao: 'Atenção',
  assinatura: 'Assinatura',
  aurora_acorde: 'Aurora · Acorde',
  aurora_resposta: 'Aurora · Resposta',
} as const;

// Long pieces must never become automatic notice tones, even via a tampered setting.
export const listeningTracks = {
  rota: { title: 'Rota', description: 'Tema do CrewCheck' },
  despertar: { title: 'Despertar', description: 'Prévia do toque. Não ativa o alarme.' },
  chamada: { title: 'Chamada', description: 'Defina o toque do contato no celular. A prévia não altera as chamadas.' },
  aurora: { title: 'Aurora', description: 'Releitura · marimba e violão' },
  horizonte: { title: 'Horizonte', description: 'Releitura · violões e piano' },
} as const;

export type AlertSound = keyof typeof alertSounds;
export type ListeningTrack = keyof typeof listeningTracks;
export type NotificationSound = 'off' | 'a320-interphone' | 'crewcheck' | AlertSound;
export type NoticeContext = Pick<CrewCheckPulseMessage, 'priority' | 'category' | 'tone'>;

export function isAlertSound(value: string): value is AlertSound {
  return Object.prototype.hasOwnProperty.call(alertSounds, value);
}

export function normalizeSound(value: string | null): NotificationSound {
  if (value === 'a320-interphone' || value === 'crewcheck' || (value && isAlertSound(value))) return value;
  return 'off';
}

export function contextualSound({ priority, category, tone }: NoticeContext): AlertSound {
  if (priority === 'critica' || tone === 'erro') return 'atencao';
  if (tone === 'sucesso') return 'confirmacao';
  switch (category) {
    case 'gate': return 'portao';
    case 'traffic': return 'saida';
    case 'roster': return 'atualizacao';
    case 'weather':
    case 'compliance':
    case 'wakeup': return 'atencao';
    default: return tone === 'atencao' ? 'atencao' : 'atualizacao';
  }
}
