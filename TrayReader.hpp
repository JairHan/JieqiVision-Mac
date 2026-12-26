#pragma once
#include "JJReader.hpp"

// JJ 的已吃区在首末行之外。它只为暗池提供已移除棋子的证据，既不改变盘上 90 点，也不保存窗口截图。
namespace Tray {
struct Token {
    int name=-1;
    float match=0,lead=0,light=0;
    double cx=0,cy=0;
};
inline Token symbol(const JJ::Raster &r,double x,double y,double pitch) {
    // 已吃的暗子可能用深色底显示，绝对木色阈值会漏掉。用亮度归一化后的字形互相关及次选差值把关。
    std::array<float,16> scores{};
    Token best;
    const auto &bank=JJ::centers();
    for(int phase=0;phase<2;phase++){
      if(phase&&best.match<.42)break;
      const double baseX=phase?best.cx:x,baseY=phase?best.cy:y;
      const double jump=phase?.008:.031;
      for(double scale:{.64,.67,.70,.73}){
        for(int v=-3;v<=3;v++)for(int u=-4;u<=4;u++){
            double cx=baseX+u*pitch*jump,cy=baseY+v*pitch*jump;
            if(cx<pitch*.25||cy<pitch*.25||cx>=r.w-pitch*.25||cy>=r.h-pitch*.25)continue;
            JJ::Patch patch;
            float light=0;
            for(int j=0;j<JJ::M;j++)for(int i=0;i<JJ::M;i++){
                const double xx=std::clamp(cx+(i-8.5)*pitch*scale/24-.5,0.,r.w-1.001);
                const double yy=std::clamp(cy+(j-8.5)*pitch*scale/24-.5,0.,r.h-1.001);
                const auto b=r.pixels.data()+4*(int(yy)*r.w+int(xx))+1;
                const double fx=xx-int(xx),fy=yy-int(yy);
                const float a=b[0]+fx*(b[4]-b[0]),c=b[4*r.w]+fx*(b[4*r.w+4]-b[4*r.w]);
                const float g=a+fy*(c-a);
                patch[j*JJ::M+i]=g;light+=g;
            }
            if(JJ::normalize(patch)<11.)continue;
            for(int k=0;k<16;k++){
                float dot=0;
                for(int i=0;i<JJ::N;i++)dot+=patch[i]*bank[k][i];
                scores[k]=std::max(scores[k],dot);
                if(dot>best.match)best={k,dot,0,light/JJ::N,cx,cy};
            }
        }
    }
    }
    if(best.name<0)return best;
    float second=0;
    for(int k=0;k<16;k++)if((k&7)!=(best.name&7))second=std::max(second,scores[k]);
    best.lead=best.match-second;
    return best;
}
#ifdef __APPLE__
inline NSArray *strip(CGImageRef frame,double cx,double cy,double pitch,bool lower){
    CGRect box=CGRectIntersection(CGRectIntegral(CGRectMake(cx-(lower?.42:4.79)*pitch,cy-.45*pitch,5.21*pitch,.90*pitch)),
      CGRectMake(0,0,CGImageGetWidth(frame),CGImageGetHeight(frame)));
    NSMutableArray *out=[NSMutableArray array];
    if(CGRectIsEmpty(box)||box.size.height<pitch*.72||box.size.width<pitch*.72)return out;
    CGImageRef region=CGImageCreateWithImageInRect(frame,box);
    if(!region)return out;
    id keep=CFBridgingRelease(region);
    const JJ::Raster raster((__bridge CGImageRef)keep);
    double x=cx-box.origin.x,y=cy-box.origin.y;
    for(int i=0;i<7;i++){
        const Token best=symbol(raster,x,y,pitch);
        if(best.name<0||best.match<.715||best.lead<.13)break;
        const int kind=best.name%8;
        if(!kind)break;
        const bool dim=best.light<125;
        if(kind!=7&&(best.match<(dim?.79:.755)||best.lead<.18))break;
        [out addObject:@[@(kind),@(lround(1000*best.match)),@(lround(1000*best.lead)),@(dim)]];
        // 下一枚依上一枚的高置信中心定位。未知背子仅作占位，不通过角标猜棋种。
        x=best.cx+(lower?.73:-.705)*pitch;
        y=best.cy;
    }
    return out;
}
inline NSDictionary *read(CGImageRef image,NSArray *fit,double ox,double oy) {
    if(fit.count!=4)return nil;
    const double x=ox+[fit[0]doubleValue],y=oy+[fit[1]doubleValue],dx=[fit[2]doubleValue],dy=[fit[3]doubleValue];
    if(!std::isfinite(dx)||!std::isfinite(dy)||dx<40||dy<36||dx>500||dx/dy<.90||dx/dy>1.18)return nil;
    NSArray *top=strip(image,x+8.05*dx,y-1.03*dy,dx,false);
    NSArray *bottom=strip(image,x-.16*dx,y+10.13*dy,dx,true);
    if(!top.count&&!bottom.count)return nil;
    return @{@"top":top,@"bottom":bottom};
}
#endif
}
