#pragma once
#include "JJWeights.hpp"
#include <algorithm>
#include <cmath>
#include <array>
#include <vector>
#import <Cocoa/Cocoa.h>

// 模板只存棋盘格内的笔画统计量。明暗和阵营分开判定，亮度归一化避免投屏色偏。
namespace JJ {
constexpr int M=18, N=M*M;
using Patch=std::array<float,N>;
inline float normalize(Patch &p){
    float sum=0,total=0,ss=0;
    for(int n=0;n<N;n++){
        float x=n%M-8.5f,y=n/M-8.5f;
        if(x*x+y*y>73)continue;
        sum+=p[n];ss+=p[n]*p[n];total++;
    }
    float mean=sum/total,scale=sqrtf(std::max(1.f,ss-mean*sum));
    for(int n=0;n<N;n++){
        float x=n%M-8.5f,y=n/M-8.5f;
        p[n]=x*x+y*y>73?0:(p[n]-mean)/scale;
    }
    return scale/sqrtf(total);
}
inline const auto &centers(){
    static const auto result=[](){
        std::array<Patch,16> bank{};
        for(int i=0;i<16;i++){
            std::copy_n(JJCenters[i],N,bank[i].begin());
            normalize(bank[i]);
        }
        return bank;
    }();
    return result;
}
struct Point {float x,y,u,v;};
struct Grid {
    double x,y,dx,dy;
    // JJ 竖屏上沿稍窄，河界附近的交点比线性等分高半个笔画。
    static double col(int c,int r){return 4+(c-4)*(1+.003*(r-4.5));}
    static double row(int r){return r-.003*r*(9-r);}
    double px(int c,int r)const{return x+col(c,r)*dx;}
    double py(int r)const{return y+row(r)*dy;}
    void fit(NSArray *boxes){
        if(dx<12||dy<12)return;
        std::vector<Point> anchors;
        for(NSArray *b in boxes){
            if([b[0] intValue]<5 || [b[1] doubleValue]<.6)continue;
            float xx=[b[2] floatValue],yy=[b[3] floatValue];
            double a=(xx-x)/dx,z=(yy-y)/dy;
            int c=lround(a),r=lround(z);
            if(c<0||c>8||r<0||r>9||fabs(a-c)>.31||fabs(z-r)>.31)continue;
            anchors.push_back({xx,yy,float(col(c,r)),float(row(r))});
        }
        for(int pass=0;pass<2;pass++){
            double t=0,u=0,v=0,uu=0,vv=0,m=0,n=0,um=0,vn=0;
            for(auto a:anchors){
                if(pass && (fabs((a.x-x)/dx-a.u)>.07 || fabs((a.y-y)/dy-a.v)>.07))continue;
                t++;u+=a.u;v+=a.v;m+=a.x;n+=a.y;
                uu+=a.u*a.u;vv+=a.v*a.v;um+=a.u*a.x;vn+=a.v*a.y;
            }
            if(t<5||uu*t-u*u<t*2||vv*t-v*v<t*2)break;
            double sx=(um*t-u*m)/(uu*t-u*u),sy=(vn*t-v*n)/(vv*t-v*v);
            if(fabs(sx/dx-1)>.08||fabs(sy/dy-1)>.08)break;
            x=(m-u*sx)/t;y=(n-v*sy)/t;dx=sx;dy=sy;
        }
    }
};
struct Cell {int id=-1;float match=0,lead=0,wood=0,red=0,shade=0,contrast=0; bool lifted=false;};
struct Raster{
    int w,h;
    std::vector<uint8_t> pixels;
    explicit Raster(CGImageRef image):w((int)CGImageGetWidth(image)),h((int)CGImageGetHeight(image)),pixels(size_t(w)*h*4) {
        CGColorSpaceRef cs=CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
        CGContextRef ctx=CGBitmapContextCreate(pixels.data(),w,h,8,4*w,cs,kCGImageAlphaPremultipliedLast|kCGBitmapByteOrder32Big);
        CGColorSpaceRelease(cs);
        if(!ctx)throw std::runtime_error("无法解码采样图像");
        CGContextDrawImage(ctx,CGRectMake(0,0,w,h),image);CGContextRelease(ctx);
    }
    Cell score(double cx,double cy,double sx,double sy)const{
        Cell cell;
        // 取格内绿通道 G 与红色分量 R-G 的协方差。红字和红圈越暗越偏红，
        // 黑字和黑圈则越暗越接近灰色。比较格内变化能抵消投屏的整体色偏。
        double sumG=0,sumRG=0,sumGG=0,sumGRG=0;
        int gold=0,pale=0,red=0,num=0,dark=0;
        for(int j=-6;j<=6;j++)for(int i=-6;i<=6;i++){
            if(i*i+j*j>36)continue;
            int u=std::clamp(int(cx+i*sx/19.),0,w-1),v=std::clamp(int(cy+j*sy/19.),0,h-1);
            auto p=pixels.data()+4*(v*w+u);
            int R=p[0],G=p[1],B=p[2];
            sumG+=G;sumRG+=R-G;sumGG+=G*G;sumGRG+=G*(R-G);
            // 投屏降低饱和度后木纹偏灰，仍要求红黄底色、字形匹配和足够的覆盖率。
            gold+=(R-B>49&&R-G>12);
            pale+=(R-B>35&&R-G>9);
            red+=(R-G>65&&G<132);
            dark+=G<80;num++;
        }
        // 仅在淡黄色覆盖格心至少三成时采用宽松色域，避免暖色棋盘的线条被当成子。
        if(pale>=num*.30)gold=pale;
        cell.wood=gold/float(num);cell.red=red/float(num);cell.shade=dark/float(num);
        const double contrast=sumGG-sumG*sumG/num;
        cell.contrast=sqrt(std::max(0.,contrast/num));
        const double slope=(sumG*sumRG/num-sumGRG)/std::max(1.,contrast);
        // 平坦区域没有足够的明暗差，不按微弱色差判断阵营。
        const int side=(contrast>num*81 ? slope>.08 : cell.red>.085) ? 0 : 8;
        if(cell.wood<.115)return cell;
        // 在交点四周小范围寻找最佳中心，解决裁剪框抖动。取最高与第二高相关系数之差。
        float top[16]={};
        for(double uy:{0.,-.026,.026})for(double ux:{0.,-.026,.026}){
            Patch a;
            for(int j=0;j<M;j++)for(int i=0;i<M;i++){
                double x=std::clamp(cx+((i-8.5)/24+ux)*sx-.5,0.,w-1.001);
                double y=std::clamp(cy+((j-8.5)/24+uy)*sy-.5,0.,h-1.001);
                const uint8_t *b=pixels.data()+4*(int(y)*w+int(x))+1;
                float fx=x-int(x),fy=y-int(y);
                float r0=b[0]+fx*(b[4]-b[0]),r1=b[4*w]+fx*(b[4*w+4]-b[4*w]);
                a[j*M+i]=r0+fy*(r1-r0);
            }
            if(normalize(a)<9)continue;
            for(int k=side;k<side+8;k++){
                float dot=0;const auto &ref=centers()[k];
                for(int n=0;n<N;n++)dot+=a[n]*ref[n];
                top[k]=std::max(top[k],dot);
            }
        }
        int index=std::max_element(top,top+16)-top;
        cell.id=index;cell.match=top[index];top[index]=0;
        cell.lead=cell.match-*std::max_element(top,top+16);
        return cell;
    }
};
inline NSDictionary *inspect(CGImageRef image,NSArray *boxes,CGRect bounds,CGPoint offset=CGPointZero){
    Grid grid{bounds.origin.x,bounds.origin.y,bounds.size.width/8,bounds.size.height/9};
    if(grid.dx<12||grid.dy<12||grid.dx/grid.dy<.72||grid.dx/grid.dy>1.35)return nil;
    grid.fit(boxes);
    Raster source(image);
    // 结算时棋盘缩进酒红色边框，角上的吃子图标也会被检测成棋。单独拦截这类页面。
    int left=0,right=0,total=0;
    auto panel=[&](int x,int y){
        auto b=&source.pixels[4*(y*source.w+x)];
        return b[0]>b[1]*1.45+10 && b[0]<195 && b[1]<114 && b[0]>b[2]*1.28;
    };
    for(int y=0;y<source.h;y+=6)for(int x=0;x<source.w/30;x+=4){
        left+=panel(x,y);right+=panel(source.w-1-x,y);total++;
    }
    if(total>0 && std::min(left,right)>.40*total)
        return @{@"covered":@YES};
    NSMutableArray *entries=[NSMutableArray arrayWithCapacity:90];
    for(int r=0;r<10;r++)for(int c=0;c<9;c++){
        double sx=grid.dx*(1+.003*(r-4.5)),sy=grid.dy*(1+.005*(r-4.5));
        Cell a=source.score(grid.px(c,r)-offset.x,grid.py(r)-offset.y,sx,sy);
        // 选中或刚放下的棋子会向上抬一点。只对中心很靠近格点且清晰的实体再定位，
        // 不把半翻开的棋子或一枚移动中的棋子同时填到两个格点。
        if(a.wood>.3 && a.match<.69){
            for(NSArray *b in boxes){
                if([b[0] intValue]<5 || [b[1] floatValue]<.50)continue;
                double bx=[b[2] doubleValue],by=[b[3] doubleValue];
                double ax=(bx-grid.px(c,r))/sx,ay=(by-grid.py(r))/sy;
                if(std::abs(ax)>.095||std::abs(ay)>.185)continue;
                // 高亮棋子会放大约一成，按检测到的直径对齐笔画的采样尺度。
                double zoom=std::clamp(.5*([b[4] doubleValue]/sx/.96+[b[5] doubleValue]/sy/.98),.94,1.16);
                auto adjusted=source.score(bx-offset.x,by-offset.y,sx*zoom,sy*zoom);
                if(adjusted.match>.64 && adjusted.lead>.135 && adjusted.id%8!=7 && adjusted.match>a.match){
                    a=adjusted;a.lifted=(std::abs(ax)>.068||std::abs(ay)>.07);
                }
            }
        }
        [entries addObject:@[@(a.id),@(int(roundf(a.match*1000))),@(int(roundf(a.lead*1000))),@(int(roundf(a.wood*100))),@(int(roundf(a.red*100))),@(int(roundf(a.shade*100))),@(a.lifted),@(int(roundf(a.contrast)))]];
    }
    int solid=0,empty=0;
    for(NSArray *a in entries){
        if([a[1] intValue]>=690 && [a[2] intValue]>=105)solid++;
        if([a[0] intValue]<0)empty++;
    }
    // 金色棋盘与木制棋子色相相同，不能用颜色分离空格，交还通用检测器处理。
    if(empty<23)solid=0;
    return @{@"solid":@(solid),@"fit":@[@(grid.x),@(grid.y),@(grid.dx),@(grid.dy)],@"squares":entries};
}
}


// 只有命中的棋盘区域才可复用。比较每个小块的亮度和颜色，不能用整图平均淹没单格变化。
// 此缓存只用于连续预览，点击前的独立复核始终走完整识别。
class BoardCache {
    static constexpr int W=126,H=140;
    std::array<unsigned char,W*H*4> prev{},current{};
    int epoch=-1;
    size_t w=0,h=0;
    double refreshed=0;
    NSDictionary *__strong cached=nil;
public:
    NSDictionary *reuse(CGImageRef img,int token,double now){
        if(!cached||token!=epoch||now-refreshed>1.5||w!=CGImageGetWidth(img)||h!=CGImageGetHeight(img))return nil;
        if(!thumbnail(img,cached,current.data()))return nil;
        for(int v=0;v<H;v+=7)for(int u=0;u<W;u+=7){
            int diff=0;
            for(int y=v;y<v+7;y++)for(int x=u;x<u+7;x++)for(int k=0;k<3;k++){
                int idx=4*(y*W+x)+k;diff+=std::abs(int(prev[idx])-current[idx]);
            }
            if(diff>190)return nil;
        }
        return cached;
    }
    void save(CGImageRef img,NSDictionary *frame,int token,double now){
        cached=nil;
        if(frame[@"error"]||!thumbnail(img,frame,prev.data()))return;
        cached=frame;epoch=token;refreshed=now;w=CGImageGetWidth(img);h=CGImageGetHeight(img);
    }
    bool thumbnail(CGImageRef img,NSDictionary *frame,unsigned char *out){
        NSArray *b=frame[@"source"],*g=frame[@"grid"];if(b.count!=4||g.count!=4)return false;
        const double bw=[g[2] doubleValue],bh=[g[3] doubleValue];
        CGRect board=CGRectMake([b[0] doubleValue]+[g[0] doubleValue]-.07*bw,[b[1] doubleValue]+[g[1] doubleValue]-.062*bh,bw*1.14,bh*1.124);
        CGImageRef crop=CGImageCreateWithImageInRect(img,board);if(!crop)return false;
        CGColorSpaceRef cs=CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
        auto ctx=CGBitmapContextCreate(out,W,H,8,W*4,cs,kCGImageAlphaPremultipliedLast|kCGBitmapByteOrder32Big);
        CGColorSpaceRelease(cs);
        if(!ctx){CGImageRelease(crop);return false;}
        CGContextSetInterpolationQuality(ctx,kCGInterpolationMedium);
        CGContextDrawImage(ctx,CGRectMake(0,0,W,H),crop);CGContextRelease(ctx);CGImageRelease(crop);return true;
    }
};
