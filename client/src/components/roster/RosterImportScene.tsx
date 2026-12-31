import { revealStartupBrand } from '../StartupProgress';
import { CabinWindow } from './CabinWindow';

export function RosterImportScene({ logo }: { logo: string }) {
  return <div className="cc-import-scene" aria-hidden="true">
    <CabinWindow variant="import">
      <img src={logo} width="80" height="80" alt="" decoding="async" onLoad={revealStartupBrand}/>
    </CabinWindow>
    <span className="cc-read-dots"/>
  </div>;
}
