#pragma once
#include "JJWeights.hpp"
#include <algorithm>
#include <cmath>
#include <array>
#include <vector>
#include <cstdint>
#ifdef __APPLE__
#import <Cocoa/Cocoa.h>
#endif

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
using Boxes=std::vector<std::array<double,6>>;
#ifdef __APPLE__
// 苹果端的逐格识别和点击前网格校验均接收 NSArray，两个入口共用同一套六列转换。
inline Boxes boxList(NSArray *boxes){
    Boxes input;
    input.reserve(boxes.count);
    for(NSArray *b in boxes)
        input.push_back({[b[0] doubleValue],[b[1] doubleValue],[b[2] doubleValue],
                         [b[3] doubleValue],[b[4] doubleValue],[b[5] doubleValue]});
    return input;
}
#endif
struct Grid {
    double x,y,dx,dy;
    // JJ 竖屏上沿稍窄，河界附近的交点比线性等分高半个笔画。
    static double col(int c,int r){return 4+(c-4)*(1+.003*(r-4.5));}
    static double row(int r){return r-.003*r*(9-r);}
    double px(int c,int r)const{return x+col(c,r)*dx;}
    double py(int r)const{return y+row(r)*dy;}
    void fit(const Boxes &boxes){
        if(dx<12||dy<12)return;
        // 将军光效偶尔让检测框向下多出半格。只有首尾两行各有多个
        // 强候选，且新行距让更多棋子精确落在交点上时才修正。
        std::vector<double> first,last;
        for(const auto &b:boxes){
            if(b[0]<5 || b[1]<.8)continue;
            double rowIndex=(b[3]-y)/dy;
            if(std::abs(rowIndex)<.18)first.push_back(b[3]);
            if(rowIndex>8.0 && rowIndex<9.18)last.push_back(b[3]);
        }
        if(first.size()>=2 && last.size()>=2){
            std::sort(first.begin(),first.end());
            std::sort(last.begin(),last.end());
            double start=first[first.size()/2],step=(last[last.size()/2]-start)/9;
            auto support=[&](double base,double pitch){
                int count=0;
                for(const auto &b:boxes){
                    if(b[0]<5 || b[1]<.65)continue;
                    double z=(b[3]-base)/pitch;
                    int r=lround(z);
                    if(r>=0 && r<=9 && std::abs(z-row(r))<.065)count++;
                }
                return count;
            };
            if(step>.89*dy && step<.975*dy && step>.92*dx && step<1.06*dx &&
               support(start,step)>=std::max(10,support(y,dy)+5)){
                y=start;dy=step;
            }
        }
        std::vector<Point> anchors;
        for(const auto &b:boxes){
            if(b[0]<5 || b[1]<.6)continue;
            float xx=b[2],yy=b[3];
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
#ifdef __APPLE__
    explicit Raster(CGImageRef image):w((int)CGImageGetWidth(image)),h((int)CGImageGetHeight(image)),pixels(size_t(w)*h*4) {
        CGColorSpaceRef cs=CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
        CGContextRef ctx=CGBitmapContextCreate(pixels.data(),w,h,8,4*w,cs,kCGImageAlphaPremultipliedLast|kCGBitmapByteOrder32Big);
        CGColorSpaceRelease(cs);
        if(!ctx)throw std::runtime_error("无法解码采样图像");
        CGContextDrawImage(ctx,CGRectMake(0,0,w,h),image);CGContextRelease(ctx);
    }
#else
    Raster(int width,int height,const uint8_t *rgba):w(width),h(height),pixels(rgba,rgba+size_t(w)*h*4){}
#endif
    Cell score(double cx,double cy,double sx,double sy,bool detectedBack=false,int inward=0,bool tray=false)const{
        Cell cell;
        // 取格内绿通道 G 与红色分量 R-G 的协方差。红字和红圈越暗越偏红，
        // 黑字和黑圈则越暗越接近灰色。比较格内变化能抵消投屏的整体色偏。
        double sumG=0,sumRG=0,sumGG=0,sumGRG=0;
        int innerWood=0,gold=0,pale=0,red=0,num=0,dark=0;
        for(int j=-6;j<=6;j++)for(int i=-6;i<=6;i++){
            if(i*i+j*j>36)continue;
            int u=std::clamp(int(cx+i*sx/19.),0,w-1),v=std::clamp(int(cy+j*sy/19.),0,h-1);
            auto p=pixels.data()+4*(v*w+u);
            int R=p[0],G=p[1],B=p[2];
            sumG+=G;sumRG+=R-G;sumGG+=G*G;sumGRG+=G*(R-G);
            // 投屏降低饱和度后木纹偏灰，仍要求红黄底色、字形匹配和足够的覆盖率。
            gold+=(R-B>49&&R-G>12);
            pale+=(R-B>35&&R-G>9);
            if(i*inward>=0 && i*i+j*j<=16 && R-B>35 && R-G>9)innerWood++;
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
        // 吃暗后 JJ 会把黑子叠上绿色遮罩，木纹不再偏黄。仅在吃子栏允许
        // 这种低亮度高对比的字形参加匹配，棋盘格仍使用原来的木纹门槛。
        if(cell.wood<.115 && !(tray && sumG/num<145 && cell.contrast>12))return cell;
        // 将军时两侧的红光只染到空格外缘。仅在检测器没有候选且格心朝内一侧仍为棋盘底色时排除。
        if(inward && innerWood==0 && cell.wood<.40 && cell.contrast<24 && cell.shade==0)
            return cell;
        // 在交点四周小范围寻找最佳中心，解决裁剪框抖动。取最高与第二高相关系数之差。
        float top[16]={};
        double bestX=0,bestY=0;
        auto sample=[&](double ux,double uy,double scale,bool backOnly){
            Patch a;
            for(int j=0;j<M;j++)for(int i=0;i<M;i++){
                double x=std::clamp(cx+((i-8.5)*scale/24+ux)*sx-.5,0.,w-1.001);
                double y=std::clamp(cy+((j-8.5)*scale/24+uy)*sy-.5,0.,h-1.001);
                const uint8_t *b=pixels.data()+4*(int(y)*w+int(x))+1;
                float fx=x-int(x),fy=y-int(y);
                float r0=b[0]+fx*(b[4]-b[0]),r1=b[4*w]+fx*(b[4*w+4]-b[4*w]);
                a[j*M+i]=r0+fy*(r1-r0);
            }
            if(normalize(a)<9)return;
            for(int k=backOnly?side+7:side;k<side+8;k++){
                float dot=0;const auto &ref=centers()[k];
                for(int n=0;n<N;n++)dot+=a[n]*ref[n];
                if(k==side+7 && dot>top[k]){bestX=ux;bestY=uy;}
                top[k]=std::max(top[k],dot);
            }
        };
        for(double uy:{0.,-.026,.026})for(double ux:{0.,-.026,.026})sample(ux,uy,1,false);
        // 暗子细圆环对投屏缩放和亚格偏移敏感。只在检测器和模板已一致时
        // 微调取样位置与直径，不改变阵营、棋种或判定阈值。
        if(detectedBack && cell.wood>.65 && top[side+7]>.45 && top[side+7]<.76 &&
           std::max_element(top,top+16)==top+side+7){
            const double x=bestX,y=bestY;
            for(double scale:{.96,1.,1.04})for(int j=-2;j<=2;j++)for(int i=-2;i<=2;i++)
                sample(x+i*.012,y+j*.012,scale,true);
        }
        int index=std::max_element(top,top+16)-top;
        cell.id=index;cell.match=top[index];top[index]=0;
        cell.lead=cell.match-*std::max_element(top,top+16);
        return cell;
    }
};
// JJ 下方吃子栏每行六格。单独读取原图中的窄条，不把小棋子送入棋盘检测器。
// 亮子和变暗的子共用归一化字形，累计数量只用于对比吃子前后的差异。
using Tray=std::array<int,16>;
inline Tray readTray(const Raster &strip,double x,double y,double dx,double dy){
    Tray counts{};
    for(int slot=0;slot<12;slot++){
        double cx=x+(.731*(slot%6)-.16)*dx,cy=y+(10.12+.745*(slot/6))*dy;
        if(cx-.29*dx<0 || cx+.29*dx>=strip.w || cy-.29*dy<0 || cy+.29*dy>=strip.h)break;
        Cell best;
        for(double v:{0.,-.045,.045})for(double u:{0.,-.04,.04}){
            auto cell=strip.score(cx+u*dx,cy+v*dy,.69*dx,.71*dy,false,0,true);
            if(cell.match>best.match)best=cell;
        }
        if(best.match<.60 || best.lead<.13 || best.id%8==0 || best.id%8==7)break;
        // 同种棋子叠放后右上角出现红色数量角标。只使用有无角标，
        // 无法区分的更大数量不作额外推断。
        int badge=0;
        for(int j=-4;j<=4;j++)for(int i=-4;i<=4;i++){
            int px=int(cx+(.23+i*.018)*dx),py=int(cy+(-.215+j*.018)*dy);
            if(px<0||px>=strip.w||py<0||py>=strip.h)continue;
            auto p=strip.pixels.data()+4*(py*strip.w+px);
            badge+=p[0]>115 && p[1]<75 && p[0]-p[1]>95 && p[2]<105;
        }
        counts[best.id]+=1+(badge>=36);
    }
    return counts;
}
struct Result {
    bool covered=false;
    int solid=0;
    std::array<std::array<int,8>,90> squares{};
};
inline Result inspectGrid(const Raster &source,const Boxes &boxes,Grid &grid,double ox=0,double oy=0){
    Result result;
    if(grid.dx<12||grid.dy<12||grid.dx/grid.dy<.72||grid.dx/grid.dy>1.35)return result;
    grid.fit(boxes);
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
        { result.covered=true;return result; }
    for(int r=0;r<10;r++)for(int c=0;c<9;c++){
        double sx=grid.dx*(1+.003*(r-4.5)),sy=grid.dy*(1+.005*(r-4.5));
        bool detectedBack=false;
        int inward=c==0?1:c==8?-1:0;
        for(const auto &b:boxes){
            if(b[0]<5)continue;
            double ax=std::abs(b[2]-grid.px(c,r))/sx,ay=std::abs(b[3]-grid.py(r))/sy;
            if(ax<.45 && ay<.45)inward=0;
            if(b[0]>=12 && b[0]<=26 && b[1]>=.80 && ax<.08 && ay<.08)
                detectedBack=true;
        }
        Cell a=source.score(grid.px(c,r)-ox,grid.py(r)-oy,sx,sy,detectedBack,inward);
        // 选中或刚放下的棋子会向上抬一点。只对中心很靠近格点且清晰的实体再定位，
        // 不把半翻开的棋子或一枚移动中的棋子同时填到两个格点。
        if(a.wood>.3 && a.match<.69){
            for(const auto &b:boxes){
                if(b[0]<5 || b[1]<.50)continue;
                double bx=b[2],by=b[3];
                double ax=(bx-grid.px(c,r))/sx,ay=(by-grid.py(r))/sy;
                // JJ 选子时圆盘会放大并向上浮动约四分之一格。只有两轴同时
                // 放大、横向仍对齐且能读回清晰字形时，才按选中状态处理。
                bool raised=ay<-.10 && ay>-.38 && std::abs(ax)<.085 && b[1]>=.65 &&
                            b[4]>1.025*sx && b[5]>1.025*sy && b[4]<1.25*sx && b[5]<1.25*sy;
                if(std::abs(ax)>.095||(!raised && std::abs(ay)>.185))continue;
                // 高亮棋子会放大约一成，按检测到的直径对齐笔画的采样尺度。
                double zoom=std::clamp(.5*(b[4]/sx/.96+b[5]/sy/.98),.94,1.16);
                auto adjusted=source.score(bx-ox,by-oy,sx*zoom,sy*zoom,raised && b[0]>=12 && b[0]<=26);
                if(raised && adjusted.match>.70 && adjusted.lead>.15 && adjusted.match>a.match &&
                   (adjusted.id%8==7)==(b[0]>=12 && b[0]<=26)){
                    a=adjusted;
                    a.lifted=true;
                    break;
                }
                if(std::abs(ay)>.185)continue;
                if(adjusted.match>.64 && adjusted.lead>.135 && adjusted.id%8!=7 && adjusted.match>a.match){
                    a=adjusted;a.lifted=(std::abs(ax)>.068||std::abs(ay)>.07);
                }
            }
        }
        result.squares[r*9+c]={a.id,int(roundf(a.match*1000)),int(roundf(a.lead*1000)),
            int(roundf(a.wood*100)),int(roundf(a.red*100)),int(roundf(a.shade*100)),a.lifted,int(roundf(a.contrast))};
    }
    int empty=0;
    for(const auto &a:result.squares){
        if(a[1]>=690 && a[2]>=105)result.solid++;
        if(a[0]<0)empty++;
    }
    // 金色棋盘与木制棋子色相相同，交还通用检测器处理。
    if(empty<23)result.solid=0;
    return result;
}
#ifdef __APPLE__
inline NSDictionary *inspect(CGImageRef image,NSArray *boxes,CGRect bounds,CGPoint offset=CGPointZero){
    Grid grid{bounds.origin.x,bounds.origin.y,bounds.size.width/8,bounds.size.height/9};
    const auto input=boxList(boxes);
    auto result=inspectGrid(Raster(image),input,grid,offset.x,offset.y);
    if(result.covered)return @{@"covered":@YES};
    NSMutableArray *entries=[NSMutableArray arrayWithCapacity:90];
    for(const auto &a:result.squares)
        [entries addObject:@[@(a[0]),@(a[1]),@(a[2]),@(a[3]),@(a[4]),@(a[5]),@(bool(a[6])),@(a[7])]];
    return @{@"solid":@(result.solid),@"fit":@[@(grid.x),@(grid.y),@(grid.dx),@(grid.dy)],@"squares":entries};
}
#endif
}
#ifdef __APPLE__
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

#endif
