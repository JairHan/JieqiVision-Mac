#pragma once
#include "PlainGlyph.hpp"
#include <array>
#include <algorithm>
#include <cmath>
#include <vector>
#include <memory>
#import <Cocoa/Cocoa.h>
#include <onnxruntime_cxx_api.h>

// 普通象棋模型分别预测四个交点、90 格的类别分布。所有中间图只在内存中存在。
// 与揭棋检测器复用串行推理队列，首次需要时才加载附加权重。
class LayoutReader {
    using Session=std::unique_ptr<Ort::Session>;
    using Quad=std::array<CGPoint,4>;
    Ort::Env &env;
    std::string posePath,layoutPath;
    Session poseNet,layoutNet;
    std::vector<float> tensor;
    struct Image {
        int w,h;
        std::vector<uint8_t> pixel;
        explicit Image(CGImageRef image):w((int)CGImageGetWidth(image)),h((int)CGImageGetHeight(image)),pixel(size_t(w)*h*4) {
            CGColorSpaceRef cs=CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
            CGContextRef ctx=CGBitmapContextCreate(pixel.data(),w,h,8,4*w,cs,kCGImageAlphaPremultipliedLast|kCGBitmapByteOrder32Big);
            CGColorSpaceRelease(cs);
            if(!ctx)throw std::runtime_error("无法读取象棋棋盘");
            CGContextDrawImage(ctx,CGRectMake(0,0,w,h),image);
            CGContextRelease(ctx);
        }
        // 仅写入 3×H×W 浮点张量，归一化参数与权重发布方一致。
        void sample(float *out,int plane,double x,double y)const {
            constexpr float mean[]={123.675f,116.28f,103.53f},stddev[]={58.395f,57.12f,57.375f};
            const bool outside=x<0||y<0||x>=w||y>=h;
            x=std::clamp(x,0.,w-1.001);y=std::clamp(y,0.,h-1.001);
            const auto *p=pixel.data()+4*(size_t(int(y))*w+int(x));
            const float a=x-int(x),b=y-int(y);
            for(int k=0;k<3;k++){
                float u=p[k]+a*(int(p[k+4])-p[k]);
                float v=p[4*w+k]+a*(int(p[4*w+k+4])-p[4*w+k]);
                out[k*plane]=((outside?0:u+b*(v-u))-mean[k])/stddev[k];
            }
        }
    };
    std::vector<Ort::Value> infer(Session &net,const std::string &path,int w,int h,int count) {
        if(!net){
            Ort::SessionOptions options;
            options.SetIntraOpNumThreads(3); options.SetInterOpNumThreads(1);
            options.AddConfigEntry("session.intra_op.allow_spinning","0");
            options.SetGraphOptimizationLevel(GraphOptimizationLevel::ORT_ENABLE_ALL);
            net=std::make_unique<Ort::Session>(env,path.c_str(),options);
        }
        Ort::AllocatorWithDefaultOptions pool;
        auto in=net->GetInputNameAllocated(0,pool);
        auto out=net->GetOutputNameAllocated(0,pool);
        auto other=count==2?net->GetOutputNameAllocated(1,pool):Ort::AllocatedStringPtr(nullptr,Ort::detail::AllocatedFree(pool));
        const char *inputs[]={in.get()}, *outputs[]={out.get(),other.get()};
        auto mem=Ort::MemoryInfo::CreateCpu(OrtArenaAllocator,OrtMemTypeDefault);
        int64_t dims[]={1,3,h,w};
        auto input=Ort::Value::CreateTensor<float>(mem,tensor.data(),3*w*h,dims,4);
        return net->Run(Ort::RunOptions{nullptr},inputs,&input,1,outputs,count);
    }
    Quad corners(const Image &im) {
        const int size=256,plane=size*size;
        double scale=std::max(im.w,im.h)*1.25;
        for(int y=0;y<size;y++)for(int x=0;x<size;x++)
            im.sample(&tensor[y*size+x],plane,im.w*.5+(x-128)*scale/size,im.h*.5+(y-128)*scale/size);
        auto r=infer(poseNet,posePath,size,size,2);
        Quad pts{};
        for(int k=0;k<2;k++){
            if(r[k].GetTensorTypeAndShapeInfo().GetElementCount()!=4*512)throw std::runtime_error("定位模型输出不匹配");
            auto buf=r[k].GetTensorData<float>();
            for(int i=0;i<4;i++){
                const float *s=buf+512*i;
                double val=(std::max_element(s,s+512)-s-256)*scale/512;
                if(k==0)pts[i].x=im.w*.5+val;
                else pts[i].y=im.h*.5+val;
            }
        }
        // 棋盘可红上或黑上，先按屏幕位置排序；阵营与逻辑方向由将帅二次校验。
        std::sort(pts.begin(),pts.end(),[](auto a,auto b){return a.y<b.y;});
        if(pts[0].x>pts[1].x)std::swap(pts[0],pts[1]);
        if(pts[2].x>pts[3].x)std::swap(pts[2],pts[3]);
        return pts;
    }
    // 单位正方形到实测四边形的单应变换，避免轻微透视引起边线漏子。
    static CGPoint project(const Quad &p,double u,double v) {
        const auto a=p[0],b=p[1],c=p[2],d=p[3];
        double x1=b.x-d.x,x2=c.x-d.x,x3=a.x-b.x-c.x+d.x;
        double y1=b.y-d.y,y2=c.y-d.y,y3=a.y-b.y-c.y+d.y;
        double den=x1*y2-x2*y1;
        double g=(x3*y2-x2*y3)/den,h=(x1*y3-x3*y1)/den;
        double w=(1+g*u+h*v);
        return CGPointMake(((b.x-a.x+g*b.x)*u+(c.x-a.x+h*c.x)*v+a.x)/w,((b.y-a.y+g*b.y)*u+(c.y-a.y+h*c.y)*v+a.y)/w);
    }
public:
    LayoutReader(Ort::Env &e,const char *pose,const char *layout):env(e),posePath(pose),layoutPath(layout),tensor(3*280*315){}
    NSDictionary *read(CGImageRef image,CGRect given,bool rotate=false,bool plain=false) {
        if(CGImageGetWidth(image)<100||CGImageGetHeight(image)<120)return nil;
        Image im(image);
        Quad q{};
        if(CGRectIsEmpty(given))q=corners(im);
        else for(int i=0;i<4;i++)q[i]=CGPointMake(given.origin.x+(i%2)*given.size.width,given.origin.y+(i/2)*given.size.height);
        for(auto p:q)if(p.x<0||p.y<0||p.x>im.w||p.y>im.h)return nil;
        double x=(q[0].x+q[2].x)/2,y=(q[0].y+q[1].y)/2;
        double w=(q[1].x+q[3].x)/2-x,h=(q[2].y+q[3].y)/2-y;
        if(w<96||h<108||w/h<.62||w/h>1.19)return nil;
        double skew=std::max({fabs(q[0].x-q[2].x)/w,fabs(q[1].x-q[3].x)/w,fabs(q[0].y-q[1].y)/h,fabs(q[2].y-q[3].y)/h});
        if(skew>.19)return nil;
        constexpr int W=280,H=315,plane=W*H;
        // 模型从 450×500 规范图中心裁出 400×450；首末交点之间的实际跨度是 350×400。
        for(int j=0;j<H;j++)for(int i=0;i<W;i++){
            double u=((i+.5)*400/W-25.5)/350, v=((j+.5)*450/H-25.5)/400;
            auto pt=project(q,rotate?1-u:u,rotate?1-v:v);
            if(!std::isfinite(pt.x)||!std::isfinite(pt.y))return nil;
            im.sample(&tensor[j*W+i],plane,pt.x,pt.y);
        }
        std::array<int,90> colors{};
        if(plain&&!PlainGlyph::classify(tensor,colors))return nil;
        auto r=infer(layoutNet,layoutPath,W,H,1);
        if(r[0].GetTensorTypeAndShapeInfo().GetElementCount()!=90*16)throw std::runtime_error("棋种模型输出不匹配");
        const float *p=r[0].GetTensorData<float>();
        NSMutableArray *entries=[NSMutableArray arrayWithCapacity:90], *boxes=[NSMutableArray array];
        // 这里转换为揭棋定位器的标签编号，只供样本裁剪与独立几何校验使用。
        static constexpr int label[]={0,0,31,27,30,32,29,28,33,9,5,8,10,7,6,11};
        NSMutableArray *points=[NSMutableArray arrayWithCapacity:90];
        int pieces=0,kings=0,weak=0,mismatch=0;
        for(int i=0;i<90;i++){
            const auto *cell=p+16*(rotate?89-i:i);
            int best=0,second=1;
            if(cell[1]>cell[0])std::swap(best,second);
            for(int c=2;c<16;++c){
                if(cell[c]>cell[best]){second=best;best=c;}
                else if(cell[c]>cell[second])second=c;
            }
            [entries addObject:@[@(best),@(cell[best]),@(second),@(cell[second])]];
            if(best==1||cell[best]<(best?.65:.62))weak++;
            if(plain&&colors[i]!=(best<2?0:best<9?1:2))mismatch++;
            auto pt=project(q,(i%9)/8.,(i/9)/9.);
            [points addObject:@[@(pt.x),@(pt.y)]];
            if(best<2)continue;
            pieces++;
            if(best==2||best==9)kings++;
            [boxes addObject:@[@(label[best]),@(cell[best]),@(pt.x),@(pt.y),@(w/9),@(h/10)]];
        }
        return @{@"source":@[@0,@0,@(im.w),@(im.h)],@"grid":@[@(x),@(y),@(w),@(h)],@"boxes":boxes,@"layout":entries,
                 @"skew":@(skew),@"pieces":@(pieces),@"kings":@(kings),@"weak":@(weak),@"rotated":@(rotate),@"points":points,@"plain":@(plain),@"mismatch":@(mismatch)};
    }
};

