import { CREWCHECK_BRAND } from '../../lib/brand';
import { revealStartupBrand } from '../StartupProgress';
import { CabinWindow } from './CabinWindow';

export function RosterImportScene() {
  return <div className="cc-import-scene" aria-hidden="true">
    <CabinWindow variant="import">
      <img src={CREWCHECK_BRAND.iconPath} width="80" height="80" alt="" decoding="async" onLoad={revealStartupBrand}/>
    </CabinWindow>
    <span className="cc-read-dots"/>
  </div>;
}
