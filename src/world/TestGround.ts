import { BoxGeometry, Color, Mesh, MeshStandardMaterial, PlaneGeometry, type Scene } from 'three';
import { Group, groups, RAPIER, type Physics, type SurfaceType } from '../core/Physics';
import type { GroundQuery } from '../player/PlayerController';

/** Phase 1 test level: flat ground with a few boxes, a ramp and steps for collision testing. */
export class TestGround implements GroundQuery {
  constructor(scene: Scene, physics: Physics) {
    const ground = new Mesh(new PlaneGeometry(200, 200), new MeshStandardMaterial({ color: new Color(0x5a4a32), roughness: 0.95 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);
    physics.addCollider(
      RAPIER.ColliderDesc.cuboid(100, 0.5, 100).setTranslation(0, -0.5, 0).setCollisionGroups(groups(Group.WORLD, 0xffff)),
      { surface: 'mud' },
    );

    const boxMat = new MeshStandardMaterial({ color: 0x6b5a3a, roughness: 0.8 });
    const addBox = (x: number, y: number, z: number, sx: number, sy: number, sz: number, rotZ = 0): void => {
      const m = new Mesh(new BoxGeometry(sx, sy, sz), boxMat);
      m.position.set(x, y, z);
      m.rotation.z = rotZ;
      m.castShadow = m.receiveShadow = true;
      scene.add(m);
      const q = m.quaternion;
      physics.addCollider(
        RAPIER.ColliderDesc.cuboid(sx / 2, sy / 2, sz / 2)
          .setTranslation(x, y, z)
          .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
          .setCollisionGroups(groups(Group.WORLD, 0xffff)),
        { surface: 'wood' },
      );
    };
    addBox(5, 0.5, -8, 1, 1, 1);
    addBox(7, 0.75, -10, 2, 1.5, 2);
    addBox(-6, 1.5, -12, 6, 3, 1);
    // Ramp.
    addBox(0, 1, -20, 8, 0.3, 4, 0.25);
    // Steps.
    for (let i = 0; i < 6; i++) addBox(-12, 0.15 + i * 0.3, -6 - i * 0.5, 3, 0.3 + i * 0.6, 0.5);
    // Low overhang to test crouching.
    addBox(12, 1.55, -8, 3, 0.3, 3);
    addBox(10.6, 0.7, -8, 0.2, 1.4, 3);
    addBox(13.4, 0.7, -8, 0.2, 1.4, 3);
  }

  waterDepth(): number {
    return 0;
  }

  surfaceAt(): SurfaceType {
    return 'mud';
  }
}
