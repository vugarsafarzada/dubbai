# Original spec from the owner (Azerbaijani, verbatim, 2026-11-30)

Kept for reference. The English rules derived from it are in CLAUDE.md and docs/.

**Salam Claude.** 

Bu folder daxilində özün və digər AI-ların hər zaman işə başlaması üçün qaydalar yazacağıq. 

İlk öncə necə birşey istədiyimi anlatım sənə.

**DubbAI** mənim öz şəxsi istifadəm üçün yaratmaq istədiyim bir video dublaj tool-u olacaq. Verdiyim content (Video) seçilən dilə tərcümə edəcək. Tərcümə seçimləri isə fərqlidi. Bunun üçün kickoff sualları olacaq. İlk öncə target content (input) verilir və kickoff sualları başlayır:

1. **Target Language** *<String>*: Burada seçilən dil contentin tərcümə olunacağı dildi. Yalnız bir dil seçə bilər. Və son seçilən dil hər zaman xatırlanmalıdı.
2. **Dubbing type** <[*Subtitle*, *OverVoice*, *Both*]>:
   1. **Subtitle**: Seçilərsə, verilən content videodursa o videonun səsisini Whisper ilə JSON-a çevirəcək -> Həmin JSON target olunan dilə  tərcümə olunacaq -> Daha sonra videonun üzərində, **Remotion** ilə  verilən style ilə (hansı ki bunu birazdan assets folderində quracağıq: subtitle style) subtitle olaraq yerləşdiriləcək və video export ediləcək. **Qeyd**: Əgər video üzərində zatən subtitle varsa onun video üzərindəki subtitle bölgəri tam təyin olaraq yeni subtitlelar tam üzərinə gələcək və köhnə arxada qalıb heç görünməyəcək şəkildə edilməlidi. Əgər seçilən subtitle style bunu qarşılamırsa bildirilməlidiki başqa style seçməlisən.
   2. **VoiceOver**: Seçilərsə bu səfər yenə verilən content videodursa videonun səsisini Whisper ilə JSON-a çevirəcək -> Həmin JSON target olunan dilə tərcümə olunacaq -> Daha sonra ElevenLabs MCP ilə səsləndiriləcək ->  Daha sonra videonun üzərində, **Remotion**  ilə uyğun zamanlama ilə yerləşdirilib export ediləcək. Burada da önəmli bir məqam varki Səsləndirmə Studio səviyyəsində olması üçün diqqət edilməsi gərəkən bəzi şeylər var:
      1. Elevenlabs-da Hər səs istifadə olunmayacaq. Bunun üçün assetsədə özümüzə səsləndirmə cadrosu yığacağıq. Mənim Elevenlabsdakı səsini bəyəndim kişi və qadınların ad və yaxud İD (Hansı sənə uyğundusa deyərsən) yerləşdirəcəyik. Ancaq o kadrodan seçiləcək
      2. Bir videoda **sən təyin etməlisən ki neçə fərqli insan səsi var və o insanların orjinaldakı səslərini elevenlabsda bizim tərcümədən sonrakı səsləndirən birinə assigne etməlisən**. Yəni hər bir orginal insan səsinə qarşılıq Elevenlabsda bir nəfər assigne edib excel faylında qeyd etməlisən. Bunu edirik ki bir videoda video boyunca o insanın səsi olsun. Yəni videonun başında başqa adam ikən videonun ortasında səs başqa insana dəyişərsə uyumsuzluq olar. Başdan qərarlaşdırırıq ki tam stuido səviyyəsində olsun.
      3. Səsləndirmə kadrosunu kickoffda soruşa bilərsən iki seçim olaraq **auto** or **manual**: auto seçilsə səsləndirmə kadrosunda videodakı personajların hansının hansı səsə assigne edilib exceldə yazılacağına sən qərar verisən. Əgər manual seçilərsə bu səfər video da hansı personajlar var siyahısnı çıxarıb hər birinə kimi assigne edim deyə soruşacaqsan mən deyəcəm. və dediklərimi excel fayılda yadında saxlayacaqsan və bundan sonrası zatən bilirsən.
      4. Video dakı **səslərin duyğularını Elevenlabsda əks etdirmək lazımdı**. **Emotionlar önəmlidi** yəni və elevenlabs bu tələbimizi kifayət qədər qarşılayır sadəcə sən doğru emotion keyləri target videodan anlayıb. səsləndirmə mətininə əlavə etməlisən ki elevenlabs bunu tanısın. Videoda gülərək deyisə elevenlabsda da gülərək, amma gülüş arxa fondakı orginaldan gəlir(**Ətraf mühitin səsi bölməsində dediyimkimi**). Videoda əsəblə deyisə elevenlabsda əsəb tonu ilə. Məsələ burada Eyni TV dəki sistemi qurmaqdı.
      5. **Ətraf mühitin səsi basdırılmamalıdı video da**. Eyni TV filimlərində olduğu kimi ətraf mühitində səsi gəlir tərcümə olunan səsdə - hətta arxada azaldılmış səs volume ilə orginal səsdə eşidilə bilər problem yoxdu.
   3. **Both**: Seçilərsə həm **Subtitle** da dediklərim, həmdə **VoiceOver**-da dediklərim ikisi birlikdə ediləcək tək bir videoda.
3. **Using Jargons** <*Boolean*>**:** Əgər jarqon istifadə etməni istərsəm burada  bəzi tərcümələrin translate sırasında səmimi olmasını istəyəcəm. Azərbaycandakı küçə jarqonları varkı hansı ki bunlar videonu daha səmimi edəcək. Bu jarqonlar assets daxilində tutulacaq və hər səfər yenisini mən dedikcə əlavə edəcəksən. (Misal üçün azərbaycanda dostlar arasında qardaş = brat). Bunların hamısını tək tək tapıb yığa bilmərik o səbəbdən video da qarşımıza çıxarsa deyərəm əlavə edərik və bəzi videolarda istifadə edərik. Amma bu jarqonlar dildən dilə həttta videodan videoya dəyişir deyə grouplaşdırılmalı və qarışdırılmamalıdı bir birinə. Eləki bəzi dialectlərdə qardaş = brat ikən bəzilərində qardaş = qərdeş deyə tələffüz edilir.  Və yaxudda bu azərbaycan dilinə tərcümə zamanı lazımdısa da çaşıb ingilis dilinə tərcümədə isitfadə edilməməlidi. Yəni qrouplaşdırma düzgün edilməldii. Əgər jarqon istifadə etməyi false etmişəmsə burada artıq sırf normal tərcümə aparılacaq sən tərəfindən.

Gördüyün kimi mənim nəzərdə tutduğum folderlər var:

- **input** = bu folder daxilinə sənə chatdan verdiyim və yaxud direct folderin içinə qoyub sənə adını dediyim fayl yada folder əsas üzərində işləyəcəyimiz scope-umuz olacaq. Hansı ki AI bu videoya fokuslanmalı, kənardakı işlərə baxmamalıdı. Əgər  chat yolu ilə versəm, bu səfər onuda gətirib bura yerləşdirsin AI. Əgər chat yolu ilə sənə link verərsəm. Bu contentin linki olduğunu bildirərsəm bu səfər sən videonu download edib inputa qoyub davam etməlisən.
- **output** = son nəticənin göründüyü yerdi. outputs daxilində folderlər şəkilində toplanacaq və folderin adı *<tarix + saat + \_ + videonun inputdakı adı>* adi ilə düşəcək) o folder daxilində videonun versiyaları olacaq. Yəni bir video tərcümə etdik deyək və onu bəyənmədim yada dəyişiklik etdiksə bu zaman yeni folder yaranmayacaq outputsdakı folderin içində sonu v1.mp4, v2.mp4, v3 .mp4 şəklində toplanacaq son bəyəndiyim adı isə final.mp4 olacaq misal üçün. 
- **progress** = bu folderdə çox önəmlidi çünki bu folder daxilində inputdan götürdüyün videonun bütün işlərini tutacaqsan, adlandırma isə eyni outputs kimi olmağına diqqət et (outputs içində necəki folderlər halında saxlayacağıqsa burdada elə). AI inputdan götürdüyü videonu  burada bir folderə çevirəcək o folder daxilində artıq jsonlar, səslər, excellər və digər istifadə olunan nə işvarsa burada olmalıdı. AI bir iş görərkən aid olduğu bu progressin içindəki folderdən kənara baxmamalıdı. Bu scope daxilində çalışacaq yəni. Tooların exportlarıda həmçinin burada toplanmalıdı. Bundan əlavə olaraq isə ən önəmlisi PROGRESS_LOG.md faylıdı. Bir işi görərkən aldığın hər qərar, etdiyin bütün şeylər, bütün addımlar və səninlə danışıb qərarlaşdırdığımız ümmiyyətlə yəni hərşey PROGRESS_LOG.md də *<tarix + \_ + saat + : + log>* formatında yazmalıdı. Bu sistem elə qurulmalıdı ki sessiyanı bağlayıb yeni bir sessiya ya keçsəm belə o sessiya açıq anlayacaq ki harda idim nə edirdim.  Hər işə progress log faylı üçün ayrıca bir subagent yaranacaq
- **tools** = Tools daxilində bu toolun istifadə edəcəyi bütün toolar yüklü olacaq, o tooları istifadə qaydaları, etdiyimiz səhvlərdən çıxardığımız dərslər və  s. İstifadə edəcəyimiz toolar:
  - Remotion
  - ArtCraft
  - Whisper
  - yt-dlp
  - ffmpeg
  - Və digər sənin üçün lazım olanlar nə varsa bura toplaya bilərsən istədiyin qədər
- **assets** = Bu folderdə artıq nələrin toplanacağını zatən yuxarıda dedim. Reusuble şeylər hansı ki digər işlərdə də istifadə olunacaq kontentlər, stylelar nə bilim artıq ağlına nə gələrsə



**GUI**

- Bunun üçün bəsit bir brauzerdə localhostda çalışan bir veb səhifə yığsan yetərlidi. 
- Bu səhifədə Mənim bütün bu toolu görə bilərəm və orada həm input verə bilər, həm progressin harada olduğunu hansı sub agentin nə etdiyini, outputsu görə bilər, digər gördüyümüz işləri görə bilər və yarıda qalan işlərə oradan davam edə bilərəm (sidebar kimi).
-  UI Üçün dizayn olaraq rəng scheması bu olsun: \["#fffcf2","#ccc5b9","#403d39","#252422","#eb5e28"\]
- yuxarıda danışdığımız subtitleların stylelarını təyin etmək, font family vermək və onlar arasında seçim etməyi buradan təmin edə bilərik
- progress faizini görmək və şef ilə danışmaq 
- tək click ilə remoiton yeni tabda açıb video editoru görmək

  
**Bəzi spesifik qaydalar:**

- Em dash - Əsla kodda videoda və heç yerdə em dash istifadə etmə
- Mənimlə danışarkən Azərbaycan dilində danış ancaq kodda, .md fayıllardında, file və folder adlarında, qaydalarda və s. İngilis dili istifadə et. 

**Subagentlərdən istifadə:**

- Subagentlərdən istifadə çox önəmlidi. Başda mənim danışdığım AI orchestra şefidi o iş görmür o idarə edir. O taskı alır anlayır və lazımlı subagentləri lazımlı model və effortla işə salır. O agentlər işi tamamlayıb Başdakı şefə bildirir.  Paralel aparılaca biləcək işlər üçündə subagent istifadə edə bilərsən. Subagent olaraq Codex və Claude istifadə edə bilərsən. Hər birinin özünə məxsus yaxşı olduğu yerlər var bunu orchestra şefi qərar verəcək.

- **Nəzarətçi subagent** - Bu agent hər yeni bir işə başlayanda yaranır və vəzifəsi: PROGRESS_LOG.md-yi işin başından sonuna qədər yazmaq və oxumaq, şefin köməkçisi kimi yanında durmaq, agent qaydalarımızı və verilən taskın işini -> doğru edildiyindən nəzarət etmək, PROGRESSin hansı mərhələdə olduğunu, nə qədər vaxt alacağını, neçə faiz iş qaldığını işlər hansılar olduğunu biləcək. Misal üçün az öncədə dedim yarıda kəsilmiş bir işə yeni bir sessionda başlasaq bu subagent şefi məlumatlandıracaqki bu işin progressi nə yerdə idi və s.  *Ayarları: Claude Opus 5.5 High*

- Hər tool üçün ayrı bir subagent yaratmağını tövsüyyə edirən. Subagentlərin bir biri ilə dialoq qurmağına icazə ver şef isə bütün subagentlər ilə mənim aramdakı yeganə köprü və idarəçidi.

