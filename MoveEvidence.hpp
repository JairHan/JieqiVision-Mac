#pragma once
#import <Cocoa/Cocoa.h>
#include <array>
#include <memory>
#include <cmath>

// 只用于判断「确实漏发终点」这一手的起点是否仍被选中。
// 一张旧帧、棋盘没动、单独的悬浮标记，都不能授权补发。
namespace MoveEvidence {
constexpr int Cell=20, W=Cell*9, H=Cell*10;
struct Sample {
    CGRect grid; // 以原窗口宽高归一化的棋盘外框（含半格边缘）。
    std::array<uint8_t,W*H*4> data{};
};
using Board=std::shared_ptr<const Sample>;

static Board capture(CGImageRef image, NSDictionary *frame) {
    NSArray *src=frame[@"source"],*grid=frame[@"grid"];
    if(!image||src.count!=4||grid.count!=4||frame[@"error"]||[frame[@"covered"]boolValue])return {};
    const double w=CGImageGetWidth(image),h=CGImageGetHeight(image);
    if(w!=[src[2]doubleValue]||h!=[src[3]doubleValue])return {};
    // 木纹棋盘的外框是粗定位。缩放会让边界漂移近两成格距，导致别处字形也像在移动。
    // 指纹必须和逐格识别器使用同一个、由棋子中心拟合的网格。明棋与通用识别仍使用原网格。
    NSDictionary *wood=frame[@"jj"];
    NSArray *fit=wood[@"fit"];
    const bool aligned=fit.count==4&&([wood[@"solid"]integerValue]>=5||[wood[@"woodPreferred"]boolValue]);
    NSArray *lattice=aligned?fit:grid;
    const double dx=[lattice[2]doubleValue]/(aligned?1:8),dy=[lattice[3]doubleValue]/(aligned?1:9);
    const double x=[lattice[0]doubleValue]+[src[0]doubleValue]-.5*dx;
    const double y=[lattice[1]doubleValue]+[src[1]doubleValue]-.5*dy;
    if(!(dx>=8&&dy>=8&&x>=-dx*.5&&y>=-dy*.5&&x+8.5*dx<=w&&y+9.5*dy<=h))return {};
    auto result=std::make_shared<Sample>();
    result->grid=CGRectMake(x/w,y/h,dx*9/w,dy*10/h);
    CGColorSpaceRef rgb=CGColorSpaceCreateDeviceRGB();
    CGContextRef ctx=CGBitmapContextCreate(result->data.data(),W,H,8,W*4,rgb,
                      (uint32_t)kCGImageAlphaPremultipliedLast|(uint32_t)kCGBitmapByteOrder32Big);
    CGColorSpaceRelease(rgb);
    if(!ctx)return {};
    const double u=Cell/dx,v=Cell/dy;
    CGContextSetInterpolationQuality(ctx,kCGInterpolationMedium);
    CGContextDrawImage(ctx,CGRectMake(-x*u,H-(h-y)*v,w*u,h*v),image);
    CGContextRelease(ctx);
    return result;
}
static int squareIndex(NSString *move,BOOL flipped,int offset=0) {
    if(move.length!=4||(offset!=0&&offset!=2))return -1;
    int col=[move characterAtIndex:offset]-'a',row=9-([move characterAtIndex:offset+1]-'0');
    if(col<0||col>=9||row<0||row>=10)return -1;
    int i=row*9+col;
    return flipped?89-i:i;
}
static bool sameGrid(const Board& a,const Board& b){
    if(!a||!b)return false;
    CGRect r=a->grid,s=b->grid;
    return fabs(CGRectGetMinX(r)-CGRectGetMinX(s))<.012*r.size.width&&
           fabs(CGRectGetMaxX(r)-CGRectGetMaxX(s))<.012*r.size.width&&
           fabs(CGRectGetMinY(r)-CGRectGetMinY(s))<.011*r.size.height&&
           fabs(CGRectGetMaxY(r)-CGRectGetMaxY(s))<.011*r.size.height;
}
static bool lifted(NSArray *rows,int source) {
    if(rows.count!=90)return false;
    int found=-1;
    for(int i=0;i<90;i++){
        NSArray *r=rows[i];
        if(![r isKindOfClass:NSArray.class]||r.count<7||![r[6]boolValue])continue;
        if(found!=-1)return false;
        found=i;
    }
    return found==source;
}
struct Delta {
    int core=0,ring=0,quarters[4]={};
};
static Delta difference(const Board &a,const Board &b,int cell){
    Delta d;
    for(int y=0;y<Cell;y++)for(int x=0;x<Cell;x++){
        auto offset=4*((cell/9*Cell+y)*W+cell%9*Cell+x);
        auto p=a->data.data()+offset,q=b->data.data()+offset;
        int dx=2*x+1-Cell,dy=2*y+1-Cell,r=dx*dx+dy*dy;
        if(r>Cell*Cell||p[3]<230||q[3]<230)continue;
        int dr=abs(q[0]-p[0]),dg=abs(q[1]-p[1]),db=abs(q[2]-p[2]);
        if(dr+dg+db<122)continue;
        if(r<144)d.core++;
        else {
            d.ring++;
            d.quarters[(x>=Cell/2)+2*(y>=Cell/2)]++;
        }
    }
    return d;
}
static bool selected(const Board &baseline,const Board &now,int source,bool raised) {
    if(source<0||source>=90||!sameGrid(baseline,now))return false;
    Delta d=difference(baseline,now,source);
    int quarters=0;
    for(int n:d.quarters)if(n>=5)quarters++;
    // 环状高亮须分布于多个象限，棋面中心仍相同。抬起的棋子另须逐格识别器明确定位到起点。
    const bool halo=quarters>=3&&d.ring>=24&&d.core<=27;
    if(!halo&&!(raised&&d.core+d.ring>=36))return false;
    int altered=0;
    for(int i=0;i<90;i++){
        if(i==source)continue;
        Delta other=difference(baseline,now,i);
        // 小范围落点提示可以容忍，大面积遮罩、棋子移走、整盘平移必须拒绝。
        if(other.core>35||other.ring>46)return false;
        if(other.ring+other.core>24&&++altered>3)return false;
    }
    return true;
}
static bool consistent(const Board &a,const Board &b,int source) {
    if(!sameGrid(a,b)||source<0||source>=90)return false;
    auto d=difference(a,b,source);
    return d.core<=16&&d.ring<=22;
}
// 起点和终点之间若已经有新画面，用旧几何抽查其余格子。只做否决，不因画面相似授予非预期点击。
// 选中光圈和合法落点的小圆点可以保留，换局、弹窗或落点已经有显著变化时停止使用这组坐标。
static bool changedUnderMove(const Board &before,const Board &now,int origin,int destination){
    if(!sameGrid(before,now))return true;
    int disturbed=0;
    for(int i=0;i<90;i++){
        if(i==origin)continue;
        auto delta=difference(before,now,i);
        if(i==destination&&delta.core>58)return true;
        if((delta.core>42||delta.ring>65)&&++disturbed>=4)return true;
    }
    return false;
}
}

// 凭据只能由本手在主队列内更新。结束共享、急停、开始新局都要释放尚未消费的凭据。
@interface QMMoveHand : NSObject {
@public
    NSString *token,*move,*fen,*task,*permit;
    BOOL flipped,sourceOnly,consumed,reviewing;
    NSUInteger session,sequence,votes;
    int epoch,checks;
    double started,lastStamp,firstVote;
    CGRect bounds;
    NSDictionary *frame;
    MoveEvidence::Board baseline,seen;
}
@end
@implementation QMMoveHand
@end
