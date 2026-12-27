import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExplorePage } from '../pages/explore/ExplorePage.jsx';
import { loadDiscovery, topicHref } from '../services/discovery-service.js';

const sdk = vi.hoisted(() => ({ search: vi.fn(), list: vi.fn() }));
const resource = vi.hoisted(() => ({ load: null, data: null, loadMore: null }));

vi.mock('../services/discovery-service.js', { spy: true });
vi.mock('../app/sdk-client.js', () => ({
  sdkConfigured: () => true,
  getSdkClient: () => ({ cards: { search: sdk.search }, tags: { list: sdk.list } }),
}));
vi.mock('../app/runtime-context.js', () => ({ getRuntimeDataMode: () => 'api' }));
vi.mock('../app/use-resource.js', () => ({
  useResource(loader, initial) {
    resource.load = loader;
    return { data: resource.data || initial, status: 'success' };
  },
}));
vi.mock('../layouts/AppShell.jsx', () => ({ AppShell: ({ children }) => children }));
vi.mock('../features/feed/FeedLayout.jsx', () => ({ FeedLayoutControl: () => null }));
vi.mock('../features/feed/FeedCollection.jsx', () => ({ FeedCollection: () => null }));
vi.mock('../ui/index.js', async (importOriginal) => ({
  ...await importOriginal(),
  Button: ({ label, onClick }) => {
    if (label === '加载更多') resource.loadMore = onClick;
    return <button type="button">{label}</button>;
  },
}));

function renderTopic(href) {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[href]}>
      <Routes><Route path="/topic/:slug" element={<ExplorePage topic />} /></Routes>
    </MemoryRouter>,
  );
}

function openTopic(href) {
  renderTopic(href);
  return resource.load();
}

describe('topic links', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resource.load = null;
    resource.data = null;
    resource.loadMore = null;
    sdk.search.mockResolvedValue({ data: [] });
  });

  it.each(['城市漫步', '100%满意', '折扣%20', '折扣%2F', '折扣%2f', '折扣/', '折扣%25'])('opens the exact topic named %s with and without a link ID', async (name) => {
    const topic = { id: 12, name };
    sdk.list.mockResolvedValue([topic]);
    const links = [topicHref(topic), topicHref({ name })];
    for (const href of links) {
      const result = await openTopic(href);
      expect(result.topic).toMatchObject(topic);
      expect(sdk.search).toHaveBeenLastCalledWith(expect.objectContaining({ tag_id: 12 }));
    }
  });

  it('uses the link ID before the stale name of another topic', async () => {
    const oldName = { id: 8, name: '城市漫步' };
    const renamed = { id: 12, name: '城市散步' };
    sdk.list.mockResolvedValue([oldName, renamed]);
    const result = await openTopic(topicHref({ id: 12, name: oldName.name }));
    expect(result.topic).toMatchObject(renamed);
    expect(sdk.search).toHaveBeenCalledWith(expect.objectContaining({ tag_id: 12 }));
  });

  it('keeps name fallback for a missing link ID', async () => {
    const topic = { id: 12, name: '城市漫步' };
    sdk.list.mockResolvedValue([topic]);
    const result = await openTopic(topicHref({ id: 8, name: topic.name }));
    expect(result.topic).toMatchObject(topic);
    expect(sdk.search).toHaveBeenCalledWith(expect.objectContaining({ tag_id: 12 }));
  });

  it.each([
    [2, '城市漫步', true],
    [8, '随手记录', true],
    [12, '100%满意', false],
  ])('keeps topic %i (%s) on the next page even if its name is reused', async (id, name, includeId) => {
    const href = topicHref(includeId ? { id, name } : { name });
    sdk.list.mockResolvedValueOnce([{ id, name }]).mockResolvedValue([{ id: 29, name }]);
    sdk.search.mockResolvedValueOnce({ data: [], pagination: { currentPage: 1, totalPages: 2, totalItems: 31 } });
    resource.data = await openTopic(href);
    expect(resource.data.topic.id).toBe(id);
    expect(renderTopic(href)).toContain('加载更多');
    loadDiscovery.mockClear();
    resource.loadMore();
    expect(loadDiscovery).toHaveBeenCalledExactlyOnceWith({
      topic: true,
      query: includeId ? `${id}-${name}` : name,
      resolvedTopic: resource.data.topic,
      sort: 'latest',
      page: 2,
      signal: expect.any(AbortSignal),
    });
    await vi.waitFor(() => expect(sdk.search).toHaveBeenNthCalledWith(2, expect.objectContaining({ tag_id: id, page: 2 })));
    expect(sdk.list).toHaveBeenCalledOnce();
  });

  it('hides the load-more action when the topic has only one page', async () => {
    const topic = { id: 2, name: '城市漫步' };
    const href = topicHref(topic);
    sdk.list.mockResolvedValue([topic]);
    resource.data = await openTopic(href);
    expect(renderTopic(href)).not.toContain('加载更多');
  });
});
