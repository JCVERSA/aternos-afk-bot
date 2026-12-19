from PIL import Image, ImageFilter
import numpy as np, os, cv2
from scipy import ndimage as ndi
from skimage import color
import re
names_B="teacup lightbulb cactus mitten soft_serve dumpling paper_lantern sun_disc snail_shell padlock cupcake scallop_shell paper_bag cassette_tape cookie avocado_half pretzel mailbox lighthouse thread_spool popsicle rain_boot pine_cone ocean_wave toast_slice".split()
names_A="bauhaus_stack memphis_blob swiss_quarter_circle woven_textile cyanotype mochi voxel_sprite low_poly_rock toy_block watercolor_blob chalk_drawing hardcover_book macrame kintsugi_bowl boba_cup art_deco_fan tree_ring_slice coiled_spring lollipop ringed_planet molar_tooth straw_sun_hat kitchen_sponge candle_stub impasto_blob".split()
grids={
 'A':('/mnt/user-data/uploads/Grid_of_twenty_five_mascots_0ff22133_2K.jpg',names_A,26,[337,743,1148,1552,1960],[35,327,616,905,1200],392,280),
 'B':('/mnt/user-data/uploads/Grid_of_25_brand_mascots_76c471c8_2K.jpg',names_B,1,[457,816,1172,1528,1888],[49,336,621,908,1192],343,270),
}
os.makedirs('cells',exist_ok=True); os.makedirs('out',exist_ok=True)
NOSHADOW={'mochi','boba_cup','molar_tooth','impasto_blob','candle_stub','art_deco_fan','teacup','padlock','mailbox','pretzel','cupcake','sun_disc','kitchen_sponge'}
SPECIAL={'mochi':'mochi','ocean_wave':'full','chalk_drawing':'chalk','macrame':'macrame','paper_lantern':'lantern','lightbulb':'soft'}
def comps_keep(fg,frac=0.02):
    lab_,n=ndi.label(fg)
    if n==0: return fg
    sizes=ndi.sum(fg,lab_,range(1,n+1))
    keep=np.zeros_like(fg)
    for i,s_ in enumerate(sizes):
        if s_>frac*sizes.max(): keep|=(lab_==i+1)
    return keep
def process(cell,name=''):
    mode=SPECIAL.get(name,''); name=name.split('_',0)[0] if False else name
    a=np.array(cell).astype(np.float32)/255
    h,w=a.shape[:2]
    m=6
    a=a[m:h-m,m:w-m]; h,w=a.shape[:2]
    if mode=='full':
        return np.dstack([a,np.ones((h,w),np.float32)])
    lab=color.rgb2lab(a)
    border=np.concatenate([lab[:4].reshape(-1,3),lab[-4:].reshape(-1,3),lab[:,:4].reshape(-1,3),lab[:,-4:].reshape(-1,3)])
    bg=np.median(border,axis=0)
    dL=lab[...,0]-bg[0]
    dc=np.hypot(lab[...,1]-bg[1],lab[...,2]-bg[2])
    if mode=='chalk':
        bright=lab[...,0]>38
        br=ndi.binary_closing(bright,structure=np.ones((3,3)),iterations=8)
        br=ndi.binary_fill_holes(br)
        br=ndi.binary_opening(br,structure=np.ones((3,3)),iterations=16)
        k=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(101,101))
        br=cv2.morphologyEx(br.astype(np.uint8),cv2.MORPH_OPEN,k).astype(bool)
        fg=comps_keep(br,0.3)
    elif mode=='mochi':
        m_=lab[...,1]<bg[1]-6.5
        m_=ndi.binary_closing(m_,iterations=4)
        m_=ndi.binary_fill_holes(m_)
        m_=cv2.morphologyEx(m_.astype(np.uint8),cv2.MORPH_OPEN,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(41,41))).astype(bool)
        m_=comps_keep(m_,0.3)
        fg=ndi.binary_fill_holes(m_)
    elif mode=='macrame':
        dist=dc+np.where(dL<0,0.5*(-dL),0.6*dL)
        fg=dist>4.5
        fg=ndi.binary_opening(fg,iterations=1)
        fg=ndi.binary_closing(fg,iterations=3)
        fg=comps_keep(fg,0.01)
        fg=ndi.binary_fill_holes(ndi.binary_closing(fg,iterations=6))
    else:
        dist=dc+np.where(dL<0,(0.04 if name=='mochi' else 0.18)*(-dL),0.6*dL)
        raw=dist>(3.2 if mode in ('hull','lantern') else 4.2 if mode=='soft' else 10.0 if name=='mochi' else 7.0)
        if mode not in ('hull','soft','lantern'):
            rgb=a.sum(2,keepdims=True)+1e-6
            nrm=a/rgb
            bgrgb=np.median(np.concatenate([a[:4].reshape(-1,3),a[-4:].reshape(-1,3),a[:,:4].reshape(-1,3),a[:,-4:].reshape(-1,3)]),axis=0)
            bn=bgrgb/bgrgb.sum()
            nd=np.abs(nrm-bn).sum(2)
            nth={'cactus':0.13,'kintsugi_bowl':0.06}.get(name,0.07); dmin={'mochi':-30,'kintsugi_bowl':-22}.get(name,-45)
            shadow=(nd<nth)&(dL<-0.3)&(dL>dmin)
            if name in NOSHADOW: shadow=shadow&False
            bgc=(~raw)|shadow
            bl,bn_=ndi.label(bgc)
            edge=set(np.unique(np.concatenate([bl[0],bl[-1],bl[:,0],bl[:,-1]])))-{0}
            bgreg=np.isin(bl,list(edge))
            raw=(~bgreg)&((dist>7.0)|shadow)
        raw=ndi.binary_opening(raw,iterations=1)
        raw=ndi.binary_closing(raw,iterations=2)
        keep=comps_keep(raw,0.02)
        if mode=='lantern':
            ys,xs=np.where(keep)
            x0_,x1_=xs.min(),xs.max(); y0_,y1_=ys.min(),ys.max()
            hh=y1_-y0_
            em=np.zeros(keep.shape,np.uint8)
            cv2.ellipse(em,(int((x0_+x1_)/2),int(y0_+hh*0.5)),(int((x1_-x0_)/2),int(hh*0.36)),0,0,360,1,-1)
            fg=(em.astype(bool))|keep
            fg=ndi.binary_closing(fg,iterations=3)
        elif mode=='hull':
            ys,xs=np.where(keep)
            pts=np.column_stack([xs,ys]).astype(np.int32)
            hull=cv2.convexHull(pts)
            hm=np.zeros(keep.shape,np.uint8); cv2.fillConvexPoly(hm,hull,1)
            fg=hm.astype(bool)
        else:
            small=comps_keep(raw,0.0005)
            filled=ndi.binary_fill_holes(keep)
            holes=filled&~keep
            hl,hn=ndi.label(holes)
            fg=keep.copy()
            for i in range(1,hn+1):
                hmk=hl==i
                ar=hmk.sum()
                hf=ndi.binary_fill_holes(hmk)
                cy=ndi.center_of_mass(hmk)[0]
                if ar<0.004*keep.sum() or hf.sum()>ar+5 or (name=='pretzel' and cy<0.62*h) or (name=='mailbox' and ar>0.01*keep.sum() and cy<0.7*h):
                    fg|=hf
            # islands inside filled holes: re-add small comps lying inside filled area
            fg|=(small&ndi.binary_fill_holes(fg))
    # --- edge matting + colour decontamination ---
    bgrgb=np.median(np.concatenate([a[:4].reshape(-1,3),a[-4:].reshape(-1,3),a[:,:4].reshape(-1,3),a[:,-4:].reshape(-1,3)]),axis=0)
    core=ndi.binary_erosion(fg,iterations=3)
    if core.sum()<50: core=ndi.binary_erosion(fg,iterations=1)
    outer=ndi.binary_dilation(fg,iterations=1)
    band=outer&~core
    dist_,(iy,ix)=ndi.distance_transform_edt(~core,return_indices=True)
    F=a[iy,ix]                       # nearest solid interior colour
    Fb=F-bgrgb; pb=a-bgrgb
    den=(Fb**2).sum(2)
    proj=np.where(den>0.012,(pb*Fb).sum(2)/np.maximum(den,1e-6),1.0)
    alpha_m=np.clip(proj*1.15-0.05,0,1)
    maskalpha=cv2.GaussianBlur(ndi.binary_erosion(fg,iterations=1).astype(np.float32),(0,0),0.7)
    alpha=np.where(core,1.0,np.where(band,np.minimum(alpha_m,np.maximum(maskalpha,0.0)+0.0 if False else alpha_m),0.0))
    alpha=np.where(band&(den<=0.012),maskalpha,alpha)
    # outer ring beyond the mask only keeps weak alpha
    ring=band&~fg
    alpha=np.where(ring,alpha*0.6,alpha)
    rgb=np.where(band[...,None],F,a)  # replace fringe colour by interior colour
    ys,xs=np.where(alpha>0.02)
    y0,y1,x0,x1=ys.min(),ys.max()+1,xs.min(),xs.max()+1
    return np.dstack([rgb,alpha])[y0:y1,x0:x1]
def fit(rgba,S=512,margin=0.07):
    h,w=rgba.shape[:2]
    inner=int(S*(1-2*margin))
    sc=inner/max(h,w)
    nh,nw=max(1,round(h*sc)),max(1,round(w*sc))
    im=Image.fromarray((rgba*255).astype(np.uint8),'RGBA')
    # premultiply-safe resize
    im=im.resize((nw,nh),Image.LANCZOS)
    can=Image.new('RGBA',(S,S),(0,0,0,0))
    can.paste(im,((S-nw)//2,(S-nh)//2))
    return can
import sys
res={}
for g,(f,names,start,xs,ys,cw,ch) in grids.items():
    img=Image.open(f)
    for i,nm in enumerate(names):
        r,c=divmod(i,5)
        cell=img.crop((xs[c],ys[r],xs[c]+cw,ys[r]+ch))
        idx=start+i
        cell.save(f'cells/{idx:02d}_{nm}.png')
        rgba=process(cell,nm)
        out=fit(rgba)
        out.save(f'out/{idx:02d}_{nm}.png')
# contact sheet
fs=sorted(os.listdir('out'))
for part,sub in (('1',fs[:25]),('2',fs[25:])):
    sheet=Image.new('RGB',(5*256,5*256),(255,0,255))
    for k,fn in enumerate(sub):
        im=Image.open('out/'+fn).resize((256,256))
        sheet.paste(im,((k%5)*256,(k//5)*256),im)
    sheet.save(f'sheet{part}.png')

dark=Image.new('RGB',(5*256,5*256),(25,25,30))
fs=sorted(os.listdir('out'))
for part,sub in (('1d',fs[:25]),('2d',fs[25:])):
    sh=Image.new('RGB',(5*256,5*256),(250,250,250))
    for k,fn in enumerate(sub):
        im=Image.open('out/'+fn).resize((256,256))
        sh.paste(im,((k%5)*256,(k//5)*256),im)
    sh.save(f'sheet{part}.png')
