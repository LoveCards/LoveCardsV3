import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as profileService from '../services/profile-service.js';
import * as interaction from '../ui/interaction.jsx';
import { renderRoute } from './renderRoute.jsx';

const origin = 'https://cards.example';
const path = '/me?tab=saved#items';

function renderShareAction() {
  vi.spyOn(interaction, 'useToast').mockReturnValue(vi.fn());
  const menu = vi.spyOn(interaction, 'ActionMenu');
  renderRoute(path);
  const [props] = menu.mock.calls.find(([item]) => item.label === '更多个人操作');
  vi.stubGlobal('window', { location: new URL(path, origin) });
  vi.stubGlobal('document', { title: '我的' });
  return props.items.find((item) => item.label === '分享主页').onClick;
}

describe('owner profile sharing', () => {
  beforeEach(() => vi.stubEnv('VITE_DATA_MODE', 'design-preview'));
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('shares the public UID route without the owner tab or fragment', () => {
    const share = vi.fn();
    const onClick = renderShareAction();
    vi.stubGlobal('navigator', { share });
    onClick();
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ url: origin + '/user/100000000000' }));
  });

  it('copies the public profile URL when native sharing is unavailable', () => {
    const writeText = vi.fn();
    const onClick = renderShareAction();
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    onClick();
    expect(writeText).toHaveBeenCalledWith(origin + '/user/100000000000');
  });

  it('does not share the owner route when the UID is missing', () => {
    const snapshot = profileService.getProfileSnapshot();
    vi.spyOn(profileService, 'getProfileSnapshot').mockReturnValue({
      ...snapshot, user: { ...snapshot.user, uid: null },
    });
    const share = vi.fn();
    const onClick = renderShareAction();
    vi.stubGlobal('navigator', { share });
    onClick();
    expect(share).not.toHaveBeenCalled();
  });
});
