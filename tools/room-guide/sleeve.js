// The v07 miniature was sculpted holding the atlas with both hands. The
// left sleeve, cuff, hand and embroidery occupy separate, disconnected islands
// in its untextured block. Keep the atlas and the gripping hand intact.
const LibrarySleeve = (() => {
  function without(indices,vertexCount,islands) {
    if (vertexCount !== 37573) throw Error('Unexpected v07 reader topology');
    const remove = new Uint8Array(vertexCount);
    for (const [a,b] of islands) remove.fill(1,a,b);
    const keep = new Uint16Array(indices.length);
    let size = 0;
    for (let i=0; i<indices.length; i+=3) {
      const a=indices[i], b=indices[i+1], c=indices[i+2];
      if (remove[a]!==remove[b] || remove[b]!==remove[c]) throw Error('Joined reader geometry');
      if (!remove[a]) {
        keep[size++]=a;
        keep[size++]=b;
        keep[size++]=c;
      }
    }
    return keep.subarray(0,size);
  }

  // A second, rigid line was sculpted above the painted mouth. Leave it
  // out of both poses so it cannot show through the moving lip corners.
  const expressive=(indices,count)=>without(indices,count,[[18088,18140]]);
  const freeHand=(indices,count)=>without(indices,count,
    [[17028,17316],[17398,17480],[17620,17760],[17852,18088]]);

  // Each piece is in its joint's local millimetres, longitudinal axis +X.
  // Closed rings at the elbow and knuckles preserve their volume when bent.
  function geometry() {
    const xyz=[], col=[], ids=[], joints=[], weights=[];
    const silk=[242,224,218], snow=[255,244,231], velvet=[29,26,47];
    const gold=[236,183,100], skin=[255,218,200], blush=[255,203,188];
    const {sin,cos,PI}=Math;
    function lathe(joint, color, rings, y=0,z=0, depth=1, pleat=0, n=14) {
      let prev;
      for (const [x,r,tint=1] of rings) {
        const start=xyz.length/3;
        for (let i=0;i<n;i++) {
          const a=i*PI*2/n, fold=pleat*cos(6*a+x*.094);
          const dy=cos(a),dz=sin(a), radius=r*(1+fold);
          xyz.push(x*40,(y+dy*radius)*40,(z+dz*radius*depth)*40);
          const tone=(.93+.062*dy+.035*Math.abs(dz)+fold*.65)*tint;
          col.push(...color.map((v,c)=>Math.min(255,Math.round(v*tone + (c===2?12:0)*(1-tone)))));
          joints.push(joint,0,0,0);
          weights.push(255,0,0,0);
          const j=(i+1)%n;
          if (prev!==undefined) ids.push(prev+i,start+i,start+j,prev+i,start+j,prev+j);
        }
        prev=start;
      }
    }
    function oval(joint,color,x,y,z,a,b,c) {
      lathe(joint,color,Array.from({length:9},(_,i)=>{
        const u=i*PI/8;
        return [x-a*cos(u),b*sin(u),.94+.06*sin(u)];
      }),y,z,c/b,0,12);
    }
    // Puff sleeve, fitted forearm, scalloped lace, double gold piping.
    lathe(0,silk,[[-14,0],[-12,11],[-6,17],[6,19.3],[13,18.7],[22,16.4],
      [40,15],[53,15.5,.96],[58,16],[63,15,.9],[71,16.6],[76,15.8],[84,10,.93],[87,0]],0,0,.96,.041,24);
    lathe(1,silk,[[-15,0],[-12,10,.93],[-5,16.5],[2,17],[13,15.4],
      [24,14.2,.97],[34,14.8],[41,14.2],[47,13.3,.92],[51,11],[55,10.5],[56,0]],0,0,.96,.056,24);
    for (const z of [-13,13]) {
      for (let i=0;i<4;i++) oval(1,gold,14+i*6,6-i*2.8,z,1.45,1.5,.95);
      oval(1,gold,29,7,z,4,1,1);
      oval(1,gold,29,7,z,1,3.7,1);
    }
    lathe(1,velvet,[[48,0],[48,13.4],[52,13.1],[63,12.1],[65,12.4],[65,0]]);
    for(const x of [49.5,62.6]) {
      const r=x<55?13.6:12.8;
      lathe(1,gold,[[x-1, r-.4],[x,r],[x+1,r-.4]]);
    }
    for (const z of [-12.7,12.7]) oval(1,gold,56,0,z,2.8,2.8,1.25);
    lathe(1,snow,[[64,10.7],[67,12],[70,13],[71,12.6],[71,0]],0,0,.96,.125,24);
    // The thumb lies across the curled fingers. The index has two independent
    // hinges, so that it can unfold after the wrist has cleared the book.
    oval(2,skin,9,0,0,17,11.8,9.7);
    for(let i=0;i<3;i++){
      oval(2,skin,20-i*1.4,1.8-i*5.35,1,9-i*.45,4.5,7.8);
    }
    oval(2,blush,13,5,6,11.2,4.9,5.1);
    oval(2,skin,19.7,4.5,6.6,6.5,4.4,4.1);
    lathe(3,skin,[[-5,0],[-3,4.8],[1,5.5],[12.8,4.65],[15,3.9],[17,0]]);
    lathe(4,skin,[[-4,0],[-2,4],[1,4.7],[9,4.2],[12,3.6],[13.6,2.2],[14.2,0]]);
    return {tex:-1,xyz:new Int16Array(xyz),col:new Uint8Array(col),ids:new Uint16Array(ids),
      joints:new Uint8Array(joints),weights:new Uint8Array(weights)};
  }
  return {expressive,freeHand,geometry};
})();
if (typeof module!=='undefined') module.exports=LibrarySleeve;
