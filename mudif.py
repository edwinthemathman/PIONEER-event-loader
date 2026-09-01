from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))

from Configurables import (
    ApplicationMgr
)
from Gaudi.Configuration import (
    INFO
)


from ROOT import PIEventType as EVT
import baseline

cfg = baseline.RunConfiguration("mudif")
histo_class = [
    baseline.EventClassification("mudif", EVT.kMudif | EVT.kMutar | EVT.kPitar).str()
]

baseline.schedule_full_baseline(cfg, histo_class)

theManager = ApplicationMgr()
theManager.EvtMax = -1
theManager.OutputLevel = INFO

cfg.Schedule(theManager)

