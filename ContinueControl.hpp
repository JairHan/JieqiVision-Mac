#pragma once
#include <array>
#include <cmath>
#include <vector>
#include <algorithm>
#import <Cocoa/Cocoa.h>

// 续盘的记录与棋局模型无关。按窗口比例重取按钮附近的小块 RGB 特征，
// 仅保存小块、点击点和宽高比，绝不把整个窗口写入方案。
namespace ContinueControl {
constexpr int W=54,H=24,N=W*H*3;
using Patch=std::array<unsigned char,N>;
static bool allowedPosition(double x,double y){
    return std::isfinite(x)&&std::isfinite(y)&&x>.01&&x<.99&&y>.025&&y<.99;
}
static bool sample(CGImageRef src,double x,double y,Patch& out,CGImageRef *preview=nullptr,double rw=0,double rh=0){
    if(!src||!allowedPosition(x,y))return false;
    const double width=CGImageGetWidth(src),height=CGImageGetHeight(src);
    const double unit=std::min(width,height);
    if(unit<160)return false;
    // 靠边时把区域移入画面，但保留原点击坐标。
    double w=unit*.27,h=w*H/W;
    if(rw>0&&rh>0){w=width*rw;h=height*rh;}
    if(w<12||h<9||w>width||h>height)return false;
    CGRect region=CGRectIntegral(CGRectMake(std::clamp(x*width-w/2,0.,width-w),
        std::clamp(y*height-h/2,0.,height-h),w,h));
    CGImageRef sub=CGImageCreateWithImageInRect(src,region);
    if(!sub)return false;
    std::array<unsigned char,W*H*4> pixels{};
    auto cs=CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    auto ctx=CGBitmapContextCreate(pixels.data(),W,H,8,W*4,cs,kCGImageAlphaPremultipliedLast|kCGBitmapByteOrder32Big);
    CGColorSpaceRelease(cs);
    if(!ctx){CGImageRelease(sub);return false;}
    CGContextSetInterpolationQuality(ctx,kCGInterpolationHigh);
    CGContextDrawImage(ctx,CGRectMake(0,0,W,H),sub);CGContextRelease(ctx);
    for(int i=0;i<W*H;i++)for(int c=0;c<3;c++)out[3*i+c]=pixels[4*i+c];
    if(preview)*preview=sub;
    else CGImageRelease(sub);
    return true;
}
static bool identifiable(const unsigned char *a){
    // 拒绝几乎纯色的空白处、单色背景和没有纹理的加载画面。
    double sum=0,ss=0;int edges=0;
    for(int i=0;i<W*H;i++){
        const double y=.299*a[3*i]+.587*a[3*i+1]+.114*a[3*i+2];
        sum+=y;ss+=y*y;
        if(i%W&&std::abs(int(a[i*3+1])-int(a[i*3-2]))>15)edges++;
    }
    const double n=W*H;
    return ss/n-(sum/n)*(sum/n)>95&&edges>13;
}
static NSData *feature(NSDictionary *step){
    if(![step isKindOfClass:NSDictionary.class])return nil;
    for(NSString *key in @[@"x",@"y",@"w",@"h",@"aspect"]){
        if(![step[key] isKindOfClass:NSNumber.class]||!std::isfinite([step[key]doubleValue]))return nil;
    }
    const double rw=[step[@"w"]doubleValue],rh=[step[@"h"]doubleValue],aspect=[step[@"aspect"]doubleValue];
    if(!(rw>.01&&rw<.9&&rh>.005&&rh<.8&&aspect>.1&&aspect<6))return nil;
    if(step[@"clickX"]||step[@"clickY"]){
        if(![step[@"clickX"]isKindOfClass:NSNumber.class]||![step[@"clickY"]isKindOfClass:NSNumber.class]||
           !allowedPosition([step[@"clickX"]doubleValue],[step[@"clickY"]doubleValue]))return nil;
    }
    if(!allowedPosition([step[@"x"] doubleValue],[step[@"y"] doubleValue]))return nil;
    if(![step[@"patch"] isKindOfClass:NSString.class]||[step[@"patch"] length]>N*2)return nil;
    NSData *data=[[NSData alloc]initWithBase64EncodedString:step[@"patch"] options:0];
    if(data.length!=N||!identifiable(static_cast<const uint8_t*>(data.bytes)))return nil;
    return data;
}
struct Hit{double x=0,y=0;bool found=false;};
static double similarity(NSData *data,const Patch &p){
    if(data.length!=N||!identifiable(p.data()))return 0;
    auto ref=static_cast<const uint8_t*>(data.bytes);
    double a=0,b=0,aa=0,bb=0,ab=0,err=0;int changed=0;
    for(int k=0;k<N;k++){
        const double v=ref[k],w=p[k],delta=fabs(v-w);
        a+=v;b+=w;aa+=v*v;bb+=w*w;ab+=v*w;err+=delta;
        changed+=delta>38;
    }
    double corr=(N*ab-a*b)/sqrt(std::max(1.,(N*aa-a*a)*(N*bb-b*b)));
    // 不能只按按钮底色判定。逐小块检查笔画变化，特别是同色按钮末尾的一字之差。
    if(corr<.951||err/N>8.0||changed>=N*.058)return 0;
    // 窗口重叠半格。相邻两字在分块边界附近变化时，不能把差异平均到不同小块里。
    for(int y=0;y<=H-6;y+=3)for(int x=0;x<=W-6;x+=3){
        int diff=0,pixels=0;
        for(int j=y;j<y+6;j++)for(int i=x;i<x+6;i++){
            int k=(j*W+i)*3;
            int d=std::max({abs(int(ref[k])-p[k]),abs(int(ref[k+1])-p[k+1]),abs(int(ref[k+2])-p[k+2])});
            diff+=d;pixels+=d>54;
        }
        if(diff>1480||pixels>=12)return 0;
    }
    return corr-err/N/600;
}
// 在整窗低分辨率图上搜寻模板，候选点回到原采样分辨率精查。不同位置若同时命中则拒绝。
static Hit locate(NSDictionary *step,CGImageRef img){
    NSData *refdata=feature(step);
    if(!refdata||!img)return {};
    const double aspect=[step[@"aspect"] doubleValue];
    const double iw=CGImageGetWidth(img),ih=CGImageGetHeight(img);
    if(!(aspect>.1&&aspect<6)||fabs(iw/ih/aspect-1)>.032)return {};
    const double x=[step[@"x"] doubleValue],y=[step[@"y"] doubleValue];
    const double x0=step[@"clickX"]?[step[@"clickX"]doubleValue]:x,y0=step[@"clickY"]?[step[@"clickY"]doubleValue]:y;
    const double rw=[step[@"w"] doubleValue],rh=[step[@"h"] doubleValue];
    if(!(rw>.01&&rw<.9&&rh>.005&&rh<.8&&allowedPosition(x0,y0)))return {};
    Patch patch{};
    if(sample(img,x,y,patch,nullptr,rw,rh)&&similarity(refdata,patch)>0)return {x0,y0,true};
    const int sw=lround(W/rw),sh=lround(H/rh);
    if(sw>920||sh>1180||sw<W||sh<H)return {};
    // 每个目标只把整窗缩放一次。在双倍网格上亚像素取样，避免在主线程反复裁图解码。
    int stride=sw*2;
    std::vector<uint8_t> rgba(4*stride*sh*2);
    auto cs=CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    auto ctx=CGBitmapContextCreate(rgba.data(),stride,sh*2,8,4*stride,cs,kCGImageAlphaPremultipliedLast|kCGBitmapByteOrder32Big);
    CGColorSpaceRelease(cs);
    if(!ctx)return {};
    CGContextSetInterpolationQuality(ctx,kCGInterpolationHigh);
    CGContextDrawImage(ctx,CGRectMake(0,0,stride,sh*2),img);CGContextRelease(ctx);
    const auto *ref=static_cast<const uint8_t*>(refdata.bytes);
    // 整体平均色会淹没按钮中央的文字。用分布在各小格的高对比点做粗筛，
    // 比较半像素网格上的 2×2 均值，兼顾缩放后细笔画和按钮平移。
    struct Point{int offset,r,g,b;};
    std::array<Point,72> points{};
    int n=0;
    for(int y=0;y<H;y+=3)for(int x=0;x<W;x+=6){
        int maxContrast=-1,k=0;
        for(int j=y;j<y+3;j++)for(int i=x;i<x+6;i++){
            int m=(j*W+i)*3;
            int contrast=0;
            for(int c=0;c<3;c++){
                if(i+1<W)contrast+=abs(int(ref[m+c])-ref[m+3+c]);
                if(j+1<H)contrast+=abs(int(ref[m+c])-ref[m+3*W+c]);
            }
            if(contrast>maxContrast){maxContrast=contrast;k=m;}
        }
        points[n++]={8*((k/3/W)*stride+k/3%W),ref[k],ref[k+1],ref[k+2]};
    }
    // 先看中心区域，尽早排除纯色、遮罩及棋盘背景。
    std::swap_ranges(points.begin(),points.begin()+24,points.begin()+24);
    struct Candidate {int value;int u,v;};
    std::vector<Candidate> shortlist;
    for(int v=0;v<=2*(sh-H);v++)for(int u=0;u<=2*(sw-W);u++){
        const uint8_t *base=rgba.data()+4*(v*stride+u);
        int error=0;
        for(const auto &q:points){
            const auto *a=base+q.offset,*b=a+stride*4;
            error+=abs(int(a[0])+a[4]+b[0]+b[4]-4*q.r)+
                   abs(int(a[1])+a[5]+b[1]+b[5]-4*q.g)+
                   abs(int(a[2])+a[6]+b[2]+b[6]-4*q.b);
            if(error>20800)break;
        }
        if(error<=20800)shortlist.push_back({error,u,v});
        if(shortlist.size()>12000)return {};
    }
    size_t best=std::min<size_t>(32,shortlist.size());
    std::partial_sort(shortlist.begin(),shortlist.begin()+best,shortlist.end(),[](const auto&a,const auto&b){return a.value<b.value;});
    Hit hit;double top=0;
    for(size_t j=0;j<best;j++){
        int u=shortlist[j].u,v=shortlist[j].v;
        const double cx=(u+W)/(sw*2.),cy=(v+H)/(sh*2.);
        for(int yy=0;yy<H;yy++)for(int xx=0;xx<W;xx++){
            const auto *p=rgba.data()+4*((v+yy*2)*stride+u+xx*2);
            for(int c=0;c<3;c++)patch[(yy*W+xx)*3+c]=(p[c]+p[4+c]+p[4*stride+c]+p[4*stride+c+4]+2)/4;
        }
        // 粗筛只提供位置。必须在原窗口的清晰图上验证局部文字，再按偏移量求点击点。
        if(!similarity(refdata,patch)&&j>=4)continue;
        for(double dx:{0.,-.20,.20})for(double dy:{0.,-.20,.20}){
            double tx=cx+dx/sw,ty=cy+dy/sh;
            const double px=x0+tx-x,py=y0+ty-y;
            if(!allowedPosition(px,py)||!sample(img,tx,ty,patch,nullptr,rw,rh))continue;
            double score=similarity(refdata,patch);
            if(score<=0)continue;
            if(hit.found&&(fabs(px-hit.x)>rw*.28||fabs(py-hit.y)>rh*.42))return {};
            if(score>top){top=score;hit={px,py,true};}
        }
    }
    return hit;
}

// 确认处理过程中窗口没有跳到别处。另设点击位置时，取样中心仍是文字或图标。
static bool stillMatches(NSDictionary *button,CGImageRef latest,const Hit &hit){
    if(!latest||!hit.found)return false;
    const double x=[button[@"x"] doubleValue],y=[button[@"y"] doubleValue];
    const double u=button[@"clickX"]?[button[@"clickX"] doubleValue]:x;
    const double v=button[@"clickY"]?[button[@"clickY"] doubleValue]:y;
    Patch patch{};
    return sample(latest,x+hit.x-u,y+hit.y-v,patch,nullptr,[button[@"w"]doubleValue],[button[@"h"]doubleValue])&&
        similarity(feature(button),patch)>0;
}
// 投屏可能有标题栏。用手机原始尺寸重算区域和偏移，并在手机独立找图。
// 投屏和手机必须同时命中同一按钮。比例或位置差异过大时不退回按坐标点击。
static Hit locatePhone(NSDictionary *button,CGImageRef screen,const Hit &mirror){
    if(!screen||!mirror.found||!feature(button))return {};
    double old=[button[@"aspect"]doubleValue],a=CGImageGetWidth(screen)/double(CGImageGetHeight(screen));
    if(fabs(a/old-1)>.16)return {};
    double sx=std::min(1.,1./a)/std::min(1.,1./old),sy=sx*a/old;
    NSMutableDictionary *adjusted=[button mutableCopy];
    adjusted[@"aspect"]=@(a);
    adjusted[@"w"]=@([button[@"w"]doubleValue]*sx);
    adjusted[@"h"]=@([button[@"h"]doubleValue]*sy);
    if(button[@"clickX"]){
        const double x=[button[@"x"]doubleValue],y=[button[@"y"]doubleValue];
        adjusted[@"clickX"]=@(x+([button[@"clickX"]doubleValue]-x)*sx);
        adjusted[@"clickY"]=@(y+([button[@"clickY"]doubleValue]-y)*sy);
    }
    auto position=locate(adjusted,screen);
    if(!position.found||fabs(position.x-mirror.x)>.08||fabs(position.y-mirror.y)>.12)return {};
    return position;
}
}
