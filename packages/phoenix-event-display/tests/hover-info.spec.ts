import { Group, Mesh, Vector3 } from 'three';
import { resolveHoverInfo } from '../src/helpers/hover-info';

describe('resolveHoverInfo', () => {
  function event(): { eventGroup: Group; add: (collection: string, object: Mesh, nested?: string) => void } {
    const eventGroup = new Group();
    eventGroup.userData['particles'] = new Map([
      [6, { trackID: 6, pdgid: -11, parentTID: 3, birthTime: 200.9, birthPos: new Vector3(), origin: 'from μ⁺ decay at 201 ns' }],
    ]);
    const add = (collection: string, object: Mesh, nested?: string) => {
      const group = new Group();
      group.name = collection;
      if (nested) {
        const inner = new Group();
        inner.name = nested;
        inner.add(object);
        group.add(inner);
      } else {
        group.add(object);
      }
      eventGroup.add(group);
    };
    return { eventGroup, add };
  }

  it("labels a hit by its detector and names its particle's origin from the truth index", () => {
    const { add } = event();
    const hit = new Mesh();
    Object.assign(hit.userData, { pdgid: -11, time: 205, edep: 0.42, trackID: 6 });
    add('RNTupleTracker', hit);

    expect(resolveHoverInfo(hit)).toEqual({
      label: 'Tracker',
      pdgid: -11,
      time: 205,
      edep: 0.42,
      trackID: 6,
      origin: 'from μ⁺ decay at 201 ns',
      process: undefined,
    });
  });

  it('finds the collection through nested groups (truth arrows, soft-secondary trajectories)', () => {
    const { add } = event();
    const line = new Mesh();
    Object.assign(line.userData, { pdgid: 11, trackID: 99, process: 'eIoni' });
    add('RNTupleTrajectories', line, 'SoftSecondaries');
    const arrowHead = new Mesh();
    Object.assign(arrowHead.userData, { pdgid: -11, trackID: 6, truthKind: 'momentum' });
    add('RNTupleTruth', arrowHead, 'arrow');

    expect(resolveHoverInfo(line)).toMatchObject({ label: 'Trajectory', process: 'eIoni', origin: undefined });
    expect(resolveHoverInfo(arrowHead)).toMatchObject({ label: 'Truth · momentum', origin: 'from μ⁺ decay at 201 ns' });
  });

  it('resolves an ATAR strip instance and reports multiple contributing particles', () => {
    const strips = new Mesh();
    strips.userData['stripPlane'] = 15;
    strips.userData['strips'] = [
      { plane: 15, layer: 7, side: 'back', strip: 42, pxlID: 101542, edep: 0.83, firstTime: 11.2, trackIDs: new Set([3, 6]) },
    ];

    expect(resolveHoverInfo(strips, 0)).toMatchObject({
      label: 'ATAR layer 7 · back (y) · strip 42',
      edep: 0.83,
      time: 11.2,
      trackID: 3,
      origin: '2 particles: TIDs 3, 6',
    });
  });
});
