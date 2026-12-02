import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';


// Mixamo bone name -> VRM humanoid bone name
const mixamoVRMRigMap = {
  mixamorigHips: 'hips',
  mixamorigSpine: 'spine',
  mixamorigSpine1: 'chest',
  mixamorigSpine2: 'upperChest',
  mixamorigNeck: 'neck',
  mixamorigHead: 'head',
};

for (const [M, v] of [['Left', 'left'], ['Right', 'right']]) {
  Object.assign(mixamoVRMRigMap, {
    [`mixamorig${M}Shoulder`]: `${v}Shoulder`,
    [`mixamorig${M}Arm`]: `${v}UpperArm`,
    [`mixamorig${M}ForeArm`]: `${v}LowerArm`,
    [`mixamorig${M}Hand`]: `${v}Hand`,
    [`mixamorig${M}UpLeg`]: `${v}UpperLeg`,
    [`mixamorig${M}Leg`]: `${v}LowerLeg`,
    [`mixamorig${M}Foot`]: `${v}Foot`,
    [`mixamorig${M}ToeBase`]: `${v}Toes`,
    [`mixamorig${M}HandThumb1`]: `${v}ThumbMetacarpal`,
    [`mixamorig${M}HandThumb2`]: `${v}ThumbProximal`,
    [`mixamorig${M}HandThumb3`]: `${v}ThumbDistal`,
  });
  for (const f of ['Index', 'Middle', 'Ring', 'Pinky']) {
    Object.assign(mixamoVRMRigMap, {
      [`mixamorig${M}Hand${f}1`]: `${v}${f}Proximal`,
      [`mixamorig${M}Hand${f}2`]: `${v}${f}Intermediate`,
      [`mixamorig${M}Hand${f}3`]: `${v}${f}Distal`,
    });
  }
}

/**
 * Loads a Mixamo .fbx and converts it into an AnimationClip for the given VRM.
 */
export async function loadMixamoAnimation(url, vrm) {
  const asset = await new FBXLoader().loadAsync(url);
  const clip = THREE.AnimationClip.findByName(asset.animations, 'mixamo.com') || asset.animations[0];
  if (!clip) throw new Error(`No animation found in ${url}`);

  const tracks = [];
  const restRotationInverse = new THREE.Quaternion();
  const parentRestWorldRotation = new THREE.Quaternion();
  const quat = new THREE.Quaternion();
  const vec = new THREE.Vector3();

  // Scale hip movement to this character's height
  const motionHipsHeight = asset.getObjectByName('mixamorigHips').position.y;
  const vrmHipsY = vrm.humanoid.getNormalizedBoneNode('hips').getWorldPosition(vec).y;
  const vrmRootY = vrm.scene.getWorldPosition(vec).y;
  const hipsPositionScale = Math.abs(vrmHipsY - vrmRootY) / motionHipsHeight;
  const isVRM0 = vrm.meta?.metaVersion === '0';

  clip.tracks.forEach((track) => {
    const [mixamoRigName, propertyName] = track.name.split('.');
    const vrmBoneName = mixamoVRMRigMap[mixamoRigName];
    const vrmNodeName = vrm.humanoid.getNormalizedBoneNode(vrmBoneName)?.name;
    const mixamoRigNode = asset.getObjectByName(mixamoRigName);
    if (vrmNodeName == null || !mixamoRigNode) return;

    mixamoRigNode.getWorldQuaternion(restRotationInverse).invert();
    mixamoRigNode.parent.getWorldQuaternion(parentRestWorldRotation);

    if (track instanceof THREE.QuaternionKeyframeTrack) {
      const values = Array.from(track.values);
      for (let i = 0; i < values.length; i += 4) {
        quat.fromArray(values, i);
        quat.premultiply(parentRestWorldRotation).multiply(restRotationInverse);
        quat.toArray(values, i);
      }
      tracks.push(
        new THREE.QuaternionKeyframeTrack(
          `${vrmNodeName}.${propertyName}`,
          track.times,
          values.map((v, i) => (isVRM0 && i % 2 === 0 ? -v : v)),
        ),
      );
    } else if (track instanceof THREE.VectorKeyframeTrack) {
      const values = track.values.map(
        (v, i) => (isVRM0 && i % 3 !== 1 ? -v : v) * hipsPositionScale,
      );
      tracks.push(new THREE.VectorKeyframeTrack(`${vrmNodeName}.${propertyName}`, track.times, values));
    }
  });

  return new THREE.AnimationClip('vrmAnimation', clip.duration, tracks);
}
