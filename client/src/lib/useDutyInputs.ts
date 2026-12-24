import { useEffect, useState } from 'react';
import { getStoredUser } from './authClient';
import { readDutyChoices } from './dutyChoices';
import { DUTY_DELAY_EVENT, readDutyDelays } from './dutyDelay';

const read = () => { const account = getStoredUser()?.id; return { choices: readDutyChoices(window.localStorage, account), delays: readDutyDelays(window.localStorage, account) }; };
/** What the home card holds for this account: stated conditions and deduced delays. */
export function useDutyInputs() {
  const [inputs, setInputs] = useState(read);
  useEffect(() => {
    const load = () => setInputs(read()), names = [DUTY_DELAY_EVENT, 'crewcheck:duty-choice', 'crewcheck:auth-changed'];
    load();
    for (const name of names) window.addEventListener(name, load);
    return () => { for (const name of names) window.removeEventListener(name, load); };
  }, []);
  return inputs;
}
