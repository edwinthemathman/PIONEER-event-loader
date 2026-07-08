import { PhoenixLoader } from '../src/loaders/phoenix-loader';
import { ColorManager } from '../src/managers/three-manager/color-manager';

describe('PhoenixLoader', () => {
  const sampleData = {
    '1/1': {
      Tracks: {
        GenericTracks: [
          { pos: [[0, 0, 0], [10, 20, 30]] as [number, number, number][], color: '#ff9900' },
        ],
      },
      Hits: {
        GenericHits: [{ pos: [10, 20, 30] as [number, number, number] }],
      },
    },
  };

  it('lists event keys', () => {
    const loader = new PhoenixLoader();
    expect(loader.getEventList(sampleData)).toEqual(['1/1']);
  });

  it('parses JSON text', () => {
    const loader = new PhoenixLoader();
    const parsed = loader.parseEventFile(JSON.stringify(sampleData));
    expect(parsed).toEqual(sampleData);
  });

  it('builds one collection group per Tracks/Hits collection', () => {
    const loader = new PhoenixLoader();
    const colorManager = new ColorManager();
    const eventGroup = loader.buildEventData(sampleData, '1/1', colorManager);

    expect(eventGroup.name).toBe('1/1');
    const names = eventGroup.children.map((child) => child.name);
    expect(names).toEqual(['GenericTracks', 'GenericHits']);

    const tracksGroup = eventGroup.children[0];
    expect(tracksGroup.children).toHaveLength(1);

    const hitsGroup = eventGroup.children[1];
    expect(hitsGroup.children).toHaveLength(1);
  });

  it('throws for an unknown event key', () => {
    const loader = new PhoenixLoader();
    expect(() => loader.buildEventData(sampleData, '2/2', new ColorManager())).toThrow();
  });
});
