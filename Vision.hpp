#pragma once
#import <Cocoa/Cocoa.h>
#include "LayoutReader.hpp"
#include <onnxruntime_cxx_api.h>
#include <cmath>
#include <algorithm>
#include <vector>
#include <memory>

struct Box { int kind; float conf, x,y,w,h; };
class Detector {
    Ort::Env env{ORT_LOGGING_LEVEL_WARNING, "Jieqi"};
    std::unique_ptr<Ort::Session> session, chars, pieces;
    static constexpr int S=640, L=S*S;
    std::vector<unsigned char> rgba=std::vector<unsigned char>(L*4);
    std::vector<float> channels=std::vector<float>(L*3);
public:
    std::unique_ptr<LayoutReader> layout;
    explicit Detector(const char *path,const char *classifier,const char *locator,const char *pose=nullptr,const char *normal=nullptr) {
        if(pose && normal)layout=std::make_unique<LayoutReader>(env,pose,normal);
        Ort::SessionOptions opt;
        opt.SetIntraOpNumThreads(3);
        opt.SetInterOpNumThreads(1);
        opt.AddConfigEntry("session.intra_op.allow_spinning","0");
        opt.SetGraphOptimizationLevel(GraphOptimizationLevel::ORT_ENABLE_ALL);
        session=std::make_unique<Ort::Session>(env,path,opt);
        pieces=std::make_unique<Ort::Session>(env,locator,opt);
        opt.SetIntraOpNumThreads(1);
        chars=std::make_unique<Ort::Session>(env,classifier,opt);
    }
    // 将窗口等比放到 640 × 640 输入中，保留边缘棋子，坐标以图像左上角为原点。
    NSArray *predict(CGImageRef img, bool outline=false) {
        const float W=CGImageGetWidth(img),H=CGImageGetHeight(img),r=std::min(S/W,S/H);
        int w=roundf(W*r),h=roundf(H*r),dx=(S-w)/2,dy=(S-h)/2;
        // 独立定位模型按训练时的整图拉伸预处理，不能沿用识别网络的补边坐标。
        if(outline){dx=dy=0;w=h=S;}
        CGColorSpaceRef cs=CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
        CGContextRef ctx=CGBitmapContextCreate(rgba.data(),S,S,8,S*4,cs,kCGImageAlphaPremultipliedLast|kCGBitmapByteOrder32Big);
        CGColorSpaceRelease(cs);
        if (!ctx) return @[];
        CGContextSetRGBFillColor(ctx,114/255.,114/255.,114/255.,1);
        CGContextFillRect(ctx,CGRectMake(0,0,S,S));
        CGContextSetInterpolationQuality(ctx,kCGInterpolationHigh);
        CGContextDrawImage(ctx,CGRectMake(dx,S-dy-h,w,h),img);
        CGContextRelease(ctx);
        for(int i=0;i<L;i++)for(int c=0;c<3;c++)channels[c*L+i]=rgba[4*i+c]/255.f;
        int64_t shape[]={1,3,S,S};
        auto mem=Ort::MemoryInfo::CreateCpu(OrtArenaAllocator,OrtMemTypeDefault);
        auto tensor=Ort::Value::CreateTensor<float>(mem,channels.data(),channels.size(),shape,4);
        const char* in[]={"images"}; const char* out[]={"output0"};
        auto result=(outline?pieces:session)->Run(Ort::RunOptions{nullptr},in,&tensor,1,out,1);
        auto dims=result[0].GetTensorTypeAndShapeInfo().GetShape();
        if(dims.size()!=3 || dims[1]!=(outline?5:38)) throw std::runtime_error("不支持的模型输出");
        const float *a=result[0].GetTensorData<float>();
        const int n=(int)dims[2];
        std::vector<Box> raw,kept;
        for(int i=0;i<n;i++){
            if(outline){
                const float conf=a[i+4*n];
                if(conf>=.22f)raw.push_back({-1,conf,a[i]*W/S,a[i+n]*H/S,a[i+2*n]*W/S,a[i+3*n]*H/S});
                continue;
            }
            int cls=-1; float conf=.055f;
            for(int k=4;k<34;k++){
                float v=a[(k+4)*n+i];
                if(v>conf){cls=k; conf=v;}
            }
            if(cls>=0)raw.push_back({cls,conf,(a[i]-dx)/r,(a[i+n]-dy)/r,a[i+2*n]/r,a[i+3*n]/r});
        }
        // 同一棋子可以同时命中多个类别，保留中心相同的最高分结果。
        std::sort(raw.begin(),raw.end(),[](const Box &x,const Box &y){return x.conf>y.conf;});
        NSMutableArray *output=[NSMutableArray array];
        for (auto &b:raw){
            bool duplicate=false;
            for(auto &k:kept)if((b.kind==4)==(k.kind==4) && std::abs(b.x-k.x)<.43f*std::min(k.w,b.w) && std::abs(b.y-k.y)<.43f*std::min(k.h,b.h)){
                duplicate=true;break;
            }
            if(duplicate)continue;
            kept.push_back(b);
            [output addObject:@[@(b.kind),@(b.conf),@(b.x),@(b.y),@(b.w),@(b.h)]];
        }
        return output;
    }
    // 两个定位器独立运行。只为低分、缺框及易混的马/炮候选额外辨字，控制连续采样开销。
    NSArray *classify(CGImageRef img,NSArray *boxes,NSArray *rough, CGRect grid) {
        const int W=(int)CGImageGetWidth(img),H=(int)CGImageGetHeight(img);
        std::vector<uint8_t> rgb(size_t(W)*H*4);
        CGColorSpaceRef cs=CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
        CGContextRef ctx=CGBitmapContextCreate(rgb.data(),W,H,8,W*4,cs,kCGImageAlphaPremultipliedLast|kCGBitmapByteOrder32Big);
        CGColorSpaceRelease(cs);
        if(!ctx)throw std::runtime_error("无法读取棋盘像素");
        CGContextDrawImage(ctx,CGRectMake(0,0,W,H),img);
        CGContextRelease(ctx);
        auto mem=Ort::MemoryInfo::CreateCpu(OrtArenaAllocator,OrtMemTypeDefault);
        Ort::AllocatorWithDefaultOptions allocator;
        auto outName=chars->GetOutputNameAllocated(0,allocator);
        const char *inputs[]={"images"},*outputs[]={outName.get()};
        int64_t dims[]={1,3,64,64};
        const double dx=grid.size.width/8,dy=grid.size.height/9;
        NSMutableArray *items=[NSMutableArray array];
        NSMutableArray *all=[NSMutableArray arrayWithArray:boxes];
        // 独立定位器仅负责确认交点上有实体，不能仅凭它的响应把暗子当成明子。
        for(NSArray *r in rough){
            double x=[r[2] doubleValue],y=[r[3] doubleValue];
            if([r[1] doubleValue]<.64)continue;
            bool strong=false;
            for(NSArray *b in boxes) {
                int k=[b[0] intValue];
                if(k==4 || fabs(x-[b[2] doubleValue])>dx*.34||fabs(y-[b[3] doubleValue])>dy*.34)continue;
                if([b[1] doubleValue]>.43 && k!=6 && k!=10 && k!=28 && k!=32) strong=true;
            }
            if(!strong)[all addObject:r];
        }
        for(NSArray *b in all){
            int k=[b[0] intValue];
            if(k==4)continue;
            const double w=[b[4] doubleValue],h=[b[5] doubleValue],x=[b[2] doubleValue],y=[b[3] doubleValue];
            if(w<.45*dx||h<.45*dy||w>1.45*dx||h>1.45*dy||w/h<.61||w/h>1.44)continue;
            if(!CGRectContainsPoint(CGRectInset(grid,-dx*.42,-dy*.42),CGPointMake(x,y)))continue;
            if(k>=12&&k<=26){[items addObject:b];continue;}
            float probabilities[7]={};int redCount=0,blackCount=0;
            NSMutableArray *descriptor=[NSMutableArray array];
            // 在一次解码的原图中直接双线性取样。只看棋子内部笔画，排除外圈和选中高亮。
            for(float z:{1.f,.93f,1.07f}){
                int left[64],top[64];float ax[64],ay[64];
                for(int j=0;j<64;j++){
                    float px=std::clamp(float(x+w*z*((j+.5)/64-.5)-.5),0.f,W-1.001f);
                    float py=std::clamp(float(y+h*z*((j+.5)/64-.5)-.5),0.f,H-1.001f);
                    left[j]=int(px);ax[j]=px-left[j];top[j]=int(py);ay[j]=py-top[j];
                }
                for(int j=0;j<64;j++)for(int i=0;i<64;i++){
                    int ix=j*64+i;
                    const uint8_t *p=rgb.data()+4*(top[j]*W+left[i]);
                    for(int c=0;c<3;c++,p++){
                        float a=p[0]+ax[i]*(int(p[4])-p[0]);
                        float b0=p[W*4]+ax[i]*(int(p[W*4+4])-p[W*4]);
                        channels[ix+c*4096]=(a+ay[j]*(b0-a))/255.f;
                    }
                    if(z==1 && (i-32)*(i-32)+(j-32)*(j-32)<18*18){
                        float r=channels[ix],g=channels[ix+4096],blue=channels[ix+8192];
                        if(r-g>.19 && g<.52 && r>blue+.15)redCount++;
                        if(g<.42 && r<.45 && blue<.46 && r-g<.14)blackCount++;
                    }
                }
                if(z==1 && (k==6||k==10||k==28||k==32||k<0)){
                    // 字形匹配用中心 40×40 的绿通道降采样，使黑字、红字都与底色分离。
                    for(int j=12;j<52;j+=2)for(int i=12;i<52;i+=2){
                        int t=4096+j*64+i;
                        float v=(channels[t]+channels[t+1]+channels[t+64]+channels[t+65])*.25f;
                        [descriptor addObject:@(int(255*v+.5f))];
                    }
                }
                auto tensor=Ort::Value::CreateTensor<float>(mem,channels.data(),3*4096,dims,4);
                auto result=chars->Run(Ort::RunOptions{nullptr},inputs,&tensor,1,outputs,1);
                const float *p=result[0].GetTensorData<float>();
                if(result[0].GetTensorTypeAndShapeInfo().GetElementCount()!=7)throw std::runtime_error("字形网络标签数量不符");
                for(int i=0;i<7;i++)probabilities[i]+=p[i]/3;
            }
            NSMutableArray *scores=[NSMutableArray array];
            for(float v:probabilities)[scores addObject:@(v)];
            int idx=(int)(std::max_element(probabilities,probabilities+7)-probabilities);
            [items addObject:[b arrayByAddingObjectsFromArray:@[@(idx),@(probabilities[idx]),scores,@(redCount),@(blackCount),descriptor]]];
        }
        return items;
    }
};
