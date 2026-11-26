#include "ColorMapFile.h"
#include <grid-files/common/GeneralFunctions.h>
#include <grid-files/common/AutoWriteLock.h>
#include <grid-files/common/AutoReadLock.h>
#include <grid-files/grid/Typedefs.h>
#include <macgyver/Exception.h>
#include <strings.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <utility>


namespace SmartMet
{
namespace T
{



/*! \brief GridGui: Constructor. */

ColorMapFile::ColorMapFile()
{
  try
  {
    mLastModified = 0;
  }
  catch (...)
  {
    throw Fmi::Exception(BCP, "Constructor failed!", nullptr);
  }
}





/*! \brief GridGui: Constructor. */

ColorMapFile::ColorMapFile(const std::string& filename)
{
  try
  {
    mFilename = filename;
    mLastModified = 0;
  }
  catch (...)
  {
    throw Fmi::Exception(BCP, "Constructor failed!", nullptr);
  }
}





/*! \brief GridGui: Constructor. */

ColorMapFile::ColorMapFile(const ColorMapFile& colorMapFile)
{
  try
  {
    mNames = colorMapFile.mNames;
    mFilename = colorMapFile.mFilename;
    mColorMap = colorMapFile.mColorMap;
    mLastModified = colorMapFile.mLastModified;
  }
  catch (...)
  {
    throw Fmi::Exception(BCP, "Constructor failed!", nullptr);
  }
}





/*! \brief GridGui: Destructor. */

ColorMapFile::~ColorMapFile()
{
  try
  {
  }
  catch (...)
  {
    Fmi::Exception exception(BCP,"Destructor failed",nullptr);
    exception.printError();
  }
}




/*! \brief GridGui: Init. */

void ColorMapFile::init()
{
  try
  {
    AutoWriteLock lock(&mModificationLock);
    loadFile();
  }
  catch (...)
  {
    throw Fmi::Exception(BCP, "Constructor failed!", nullptr);
  }
}





/*! \brief GridGui: Init. */

void ColorMapFile::init(const std::string& filename)
{
  try
  {
    mFilename = filename;
    init();
  }
  catch (...)
  {
    throw Fmi::Exception(BCP, "Constructor failed!", nullptr);
  }
}





/*! \brief GridGui: Check updates. */

bool ColorMapFile::checkUpdates()
{
  try
  {
    AutoWriteLock lock(&mModificationLock);

    time_t tt = getFileModificationTime(mFilename.c_str());

    if (tt != mLastModified  &&  (tt+3) < time(nullptr))
    {
      loadFile();
      return true;
    }
    return false;
  }
  catch (...)
  {
    throw Fmi::Exception(BCP, "Constructor failed!", nullptr);
  }
}





/*! \brief GridGui: Get values and colors. */

void ColorMapFile::getValuesAndColors(std::vector<float>& values,std::vector<unsigned int>& colors)
{
  try
  {
    AutoReadLock lock(&mModificationLock);

    for (auto& it : mColorMap)
    {
      values.emplace_back(it.first);
      colors.emplace_back(it.second);
    }
  }
  catch (...)
  {
    throw Fmi::Exception(BCP, "Constructor failed!", nullptr);
  }
}





/*! \brief GridGui: Get color. */

uint ColorMapFile::getColor(double value)
{
  try
  {
    if (value == ParamValueMissing)
      return 0x00FFFFFF;

    // NOTICE: Lock thread before usage

    // A file with names but no values: there is no first or last colour to use
    if (mColorMap.empty())
      return 0x00FFFFFF;

    auto it = mColorMap.find(value);
    if (it != mColorMap.end())
      return it->second;

    it = mColorMap.lower_bound(value);
    if (it != mColorMap.end())
    {
      if (it->first > value  && it != mColorMap.begin())
        it--;

      return it->second;
    }

    if (value > mColorMap.rbegin()->first)
      return mColorMap.rbegin()->second;

    if (value < mColorMap.begin()->first)
      return mColorMap.begin()->second;

    return 0x00FFFFFF;
  }
  catch (...)
  {
    throw Fmi::Exception(BCP, "Constructor failed!", nullptr);
  }
}




/*! \brief GridGui: Get smooth color. */

uint ColorMapFile::getSmoothColor(double value)
{
  try
  {
    if (value == ParamValueMissing)
      return 0x00FFFFFF;

    // NOTICE: Lock thread before usage

    // A file with names but no values: there is no first or last colour to use
    if (mColorMap.empty())
      return 0x00FFFFFF;

    auto it = mColorMap.find(value);
    if (it != mColorMap.end())
      return it->second;

    double lowerValue = 0;
    double upperValue = 0;
    uint lowerColor = 0;
    uint upperColor = 0;

    auto *a = (uchar*)&lowerColor;
    auto *b = (uchar*)&upperColor;

    it = mColorMap.lower_bound(value);
    if (it != mColorMap.end())
    {
      if (it->first > value)
      {
        upperValue = it->first;
        upperColor = it->second;
        if (it != mColorMap.begin())
          it--;

        lowerValue = it->first;
        lowerColor = it->second;
      }

      if (it->first < value)
      {
        lowerValue = it->first;
        lowerColor = it->second;
        if (it != mColorMap.end())
          it++;

        upperValue = it->first;
        upperColor = it->second;
      }

      double dv = upperValue - lowerValue;
      if (dv != 0)
      {
        double vv = value - lowerValue;
        double p = vv / dv;

        for (uint t=0; t<4; t++)
        {
          int d = ((int)b[t] - (int)a[t]) * p;
          a[t] = a[t] + d;
        }
      }

      return lowerColor;
    }

    if (value > mColorMap.rbegin()->first)
      return mColorMap.rbegin()->second;

    if (value < mColorMap.begin()->first)
      return mColorMap.begin()->second;

    return 0x00FFFFFF;
  }
  catch (...)
  {
    throw Fmi::Exception(BCP, "Constructor failed!", nullptr);
  }
}





/*! \brief GridGui: Get last modification time. */

time_t ColorMapFile::getLastModificationTime() const
{
  try
  {
    return mLastModified;
  }
  catch (...)
  {
    throw Fmi::Exception(BCP, "Constructor failed!", nullptr);
  }
}





/*! \brief GridGui: Get filename. */

std::string ColorMapFile::getFilename()
{
  try
  {
    return mFilename;
  }
  catch (...)
  {
    throw Fmi::Exception(BCP, "Constructor failed!", nullptr);
  }
}





/*! \brief GridGui: Get names. */

string_vec ColorMapFile::getNames()
{
  try
  {
    return mNames;
  }
  catch (...)
  {
    throw Fmi::Exception(BCP, "Constructor failed!", nullptr);
  }
}





/*! \brief GridGui: Get modification lock. */

ModificationLock* ColorMapFile::getModificationLock()
{
  try
  {
    return &mModificationLock;
  }
  catch (...)
  {
    throw Fmi::Exception(BCP, "Constructor failed!", nullptr);
  }
}




/*! \brief GridGui: Has name. */

bool ColorMapFile::hasName(const char *name)
{
  try
  {
    for (auto& mName : mNames)
    {
      if (strcasecmp(name,mName.c_str()) == 0)
        return true;
    }
    return false;
  }
  catch (...)
  {
    throw Fmi::Exception(BCP, "Constructor failed!", nullptr);
  }
}





/*! \brief GridGui: Print. */

void ColorMapFile::print(std::ostream& /*stream*/,uint /*level*/,uint /*optionFlags*/)
{
  try
  {
  }
  catch (...)
  {
    throw Fmi::Exception(BCP, "Constructor failed!", nullptr);
  }
}





/*! \brief GridGui: Load file. */

namespace
{

// Split a line into at most 99 fields separated by ';', ',' or a newline
// outside double quotes. Returns the number of fields.

uint splitFields(char *st,char *field[100])
{
  bool ind = false;
  uint c = 1;
  field[0] = st;
  char *p = st;
  while (*p != '\0'  &&  c < 100)
  {
    if (*p == '"')
      ind = !ind;

    if ((*p == ';' || *p == ','  || *p == '\n') && !ind)
    {
      *p = '\0';
      p++;
      field[c] = p;
      c++;
    }
    else
    {
      p++;
    }
  }
  c--;
  return c;
}



// The colour of a colour map line: "R;G;B", "A;R;G;B" or a hexadecimal (A)RGB value

uint parseColor(char *field[100],uint c)
{
  uint color = 0;
  auto component = [](const char *str) { return toInt64(str); };
  if (c == 4) // No Alpha
    color = 0xFF000000 + (component(field[1]) << 16) + (component(field[2]) << 8) + component(field[3]);
  else if (c == 5)
    color = (component(field[1]) << 24) + (component(field[2]) << 16) + (component(field[3]) << 8) + component(field[4]);
  else
  {
    if (strlen(field[1]) == 8)
      color = strtoul(field[1],nullptr,16);
    else // No Alpha
      color = 0xFF000000 | (strtoul(field[1],nullptr,16) & 0x00FFFFFF);
  }
  return color;
}

}  // namespace



void ColorMapFile::loadFile()
{
  try
  {
    FILE *file = fopen(mFilename.c_str(),"re");
    if (file == nullptr)
    {
      Fmi::Exception exception(BCP,"Cannot open file!");
      exception.addParameter("Filename",mFilename);
      throw exception;
    }

    mColorMap.clear();
    mNames.clear();

    char st[1000];

    while (fgets(st,1000,file) != nullptr)
    {
      if (st[0] != '#')
      {
        char *field[100];
        uint c = splitFields(st,field);

        if (c > 1)
        {
          if (field[0][0] != '\0'  &&  field[1][0] != '\0')
          {
            if (strcasecmp(field[0],"NAME") == 0)
            {
              mNames.emplace_back(field[1]);
            }
            else
            {
              double val = toDouble(field[0]);
              uint color = parseColor(field,c);

              mColorMap.insert(std::pair<double,unsigned int>(val,color));
            }
          }
        }
      }
    }
    (void)fclose(file);

    mLastModified = getFileModificationTime(mFilename.c_str());
  }
  catch (...)
  {
    throw Fmi::Exception(BCP, "Constructor failed!", nullptr);
  }
}




}
}
